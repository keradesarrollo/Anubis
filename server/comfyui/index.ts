import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { McpStdioServerConfig } from '@anthropic-ai/claude-agent-sdk'
import {
  construirWorkflowVideo,
  type EstadoComfyUI,
  type PedidoComfyUIVideo,
  type TrabajoComfyUI,
  URL_COMFYUI
} from '../../shared/comfyui.ts'
import { VENTA } from '../../shared/venta.ts'
import { cuerpo, json } from '../http.ts'

/**
 * Conector de ComfyUI para generación de video local (ADR 0028 y ADR 0014).
 * Conecta con la instancia local de ComfyUI (por defecto en http://127.0.0.1:8188) para generar
 * videos directamente en la GPU del usuario sin depender de créditos en la nube ni APIs externas.
 */

const ESPERA_MAXIMA = 50_000
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function verificarComfyUI(url = URL_COMFYUI): Promise<EstadoComfyUI> {
  const dir = url.replace(/\/+$/, '')
  try {
    const resStats = await fetch(`${dir}/system_stats`, { signal: AbortSignal.timeout(3000) })
    if (!resStats.ok) throw new Error(`ComfyUI respondió ${resStats.status}`)
    const stats = (await resStats.json()) as any

    let enFila = 0
    try {
      const resQueue = await fetch(`${dir}/queue`, { signal: AbortSignal.timeout(2000) })
      if (resQueue.ok) {
        const q = (await resQueue.json()) as any
        enFila = (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0)
      }
    } catch {}

    const dispositivos = Array.isArray(stats.devices)
      ? stats.devices.map((d: any) => ({
          nombre: d.name ?? 'GPU',
          vramLibre: d.vram_free,
          vramTotal: d.vram_total,
          torchVramLibre: d.torch_vram_free
        }))
      : []

    return {
      disponible: true,
      url: dir,
      dispositivos,
      enFila,
      versionPython: stats.system?.python_version
    }
  } catch (error) {
    return {
      disponible: false,
      url: dir,
      error: `ComfyUI no responde en ${dir}. Comprueba que esté abierto.`
    }
  }
}

export function comfyui(app: string) {
  const trabajos = new Map<string, TrabajoComfyUI>()

  async function ejecutarGeneracion(trabajo: TrabajoComfyUI, pedido: PedidoComfyUIVideo) {
    trabajo.iniciado = Date.now()
    trabajo.estado = 'generando'

    const dir = URL_COMFYUI.replace(/\/+$/, '')
    const workflow = construirWorkflowVideo(pedido)

    try {
      // 1. Enviar el prompt a ComfyUI
      const resPrompt = await fetch(`${dir}/prompt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: trabajo.id }),
        signal: AbortSignal.timeout(10_000)
      })

      if (!resPrompt.ok) {
        const errorText = await resPrompt.text().catch(() => '')
        throw new Error(`ComfyUI rechazó el prompt (${resPrompt.status}): ${errorText}`)
      }

      const promptData = (await resPrompt.json()) as { prompt_id: string; number?: number; node_errors?: any }
      trabajo.promptId = promptData.prompt_id

      if (promptData.node_errors && Object.keys(promptData.node_errors).length > 0) {
        throw new Error(`Error en nodos de ComfyUI: ${JSON.stringify(promptData.node_errors)}`)
      }

      // 2. Monitorear el progreso en /history/<prompt_id>
      const promptId = promptData.prompt_id
      const limite = Date.now() + 10 * 60_000 // 10 minutos máximo para render de video
      let completado = false
      let outputs: any = null

      while (Date.now() < limite && !completado) {
        await espera(1000)
        try {
          const resHist = await fetch(`${dir}/history/${promptId}`, { signal: AbortSignal.timeout(5000) })
          if (resHist.ok) {
            const histData = (await resHist.json()) as any
            const item = histData[promptId]
            if (item) {
              if (item.status?.status_str === 'error') {
                throw new Error(`ComfyUI falló al procesar: ${JSON.stringify(item.status.messages ?? '')}`)
              }
              if (item.status?.completed || item.outputs) {
                completado = true
                outputs = item.outputs
                break
              }
            }
          }
        } catch (e) {
          if (e instanceof Error && e.message.includes('ComfyUI falló')) throw e
        }
      }

      if (!completado || !outputs) {
        throw new Error('El render en ComfyUI excedió el tiempo límite sin entregar resultado.')
      }

      // 3. Buscar el archivo resultante (video o gif)
      let archivoEncontrado: { filename: string; subfolder?: string; type?: string } | null = null

      for (const nodo of Object.values(outputs) as any[]) {
        const lista = nodo.gifs ?? nodo.videos ?? nodo.images
        if (Array.isArray(lista) && lista.length > 0) {
          archivoEncontrado = lista[0]
          break
        }
      }

      if (!archivoEncontrado) {
        throw new Error('ComfyUI terminó la ejecución pero no devolvió ningún archivo de salida.')
      }

      // 4. Descargar el archivo resultante a la ruta de salida
      const query = new URLSearchParams({
        filename: archivoEncontrado.filename,
        subfolder: archivoEncontrado.subfolder ?? '',
        type: archivoEncontrado.type ?? 'output'
      })

      const resView = await fetch(`${dir}/view?${query}`, { signal: AbortSignal.timeout(60_000) })
      if (!resView.ok) {
        throw new Error(`No se pudo descargar el video generado desde ComfyUI (${resView.status})`)
      }

      const buffer = Buffer.from(await resView.arrayBuffer())
      mkdirSync(dirname(pedido.salida), { recursive: true })
      await writeFile(pedido.salida, buffer)

      trabajo.estado = 'lista'
      trabajo.archivo = pedido.salida
      trabajo.terminado = Date.now()
    } catch (err) {
      trabajo.estado = 'error'
      trabajo.error = err instanceof Error ? err.message : String(err)
      trabajo.terminado = Date.now()
    }
  }

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    if (path === '/api/comfyui' && req.method === 'GET') {
      const estado = await verificarComfyUI()
      return json(res, 200, {
        ...estado,
        trabajos: Array.from(trabajos.values())
      })
    }

    if (path === '/api/comfyui/generar' && req.method === 'POST') {
      try {
        const pedido = await cuerpo<PedidoComfyUIVideo>(req)
        if (!pedido.prompt || !pedido.salida) {
          return json(res, 400, { error: 'Faltan parámetros requeridos: prompt y salida' })
        }

        const id = `cui-${randomBytes(4).toString('hex')}`
        const trabajo: TrabajoComfyUI = {
          id,
          estado: 'en-fila'
        }
        trabajos.set(id, trabajo)

        // Ejecutar de fondo sin bloquear la respuesta inmediata
        void ejecutarGeneracion(trabajo, pedido)

        return json(res, 200, trabajo)
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : String(error) })
      }
    }

    const matchTrabajo = /^\/api\/comfyui\/trabajos\/([^/?#]+)$/.exec(path)
    if (matchTrabajo && req.method === 'GET') {
      const id = decodeURIComponent(matchTrabajo[1])
      const trabajo = trabajos.get(id)
      if (!trabajo) {
        return json(res, 404, { error: `No se encontró el trabajo ${id} en ComfyUI.` })
      }

      const url = new URL(req.url ?? '', 'http://x')
      const segundosEsperar = Math.min(ESPERA_MAXIMA / 1000, Number(url.searchParams.get('esperar') ?? 0))
      const hasta = Date.now() + segundosEsperar * 1000

      while ((trabajo.estado === 'en-fila' || trabajo.estado === 'generando') && Date.now() < hasta) {
        await espera(500)
      }

      return json(res, 200, trabajo)
    }

    return false
  }

  return {
    api,
    ocupado: () => {
      const activos = Array.from(trabajos.values()).filter((t) => t.estado === 'en-fila' || t.estado === 'generando')
      return activos.length ? 'ComfyUI está generando un video local. Espera a que termine.' : null
    },
    trabajos
  }
}

/**
 * El servidor MCP `comfyui` para los agentes (`mcp.mjs`).
 */
export function mcpComfyUI(): Record<string, McpStdioServerConfig> {
  const aqui = dirname(fileURLToPath(import.meta.url))
  const script = VENTA ? join(aqui, 'comfyui', 'mcp.mjs') : join(aqui, 'mcp.mjs')
  if (!existsSync(script) || !process.env.SLOTH_URL) return {}
  return {
    comfyui: {
      type: 'stdio',
      command: process.execPath,
      args: [script],
      env: { SLOTH_URL: process.env.SLOTH_URL }
    }
  }
}