/**
 * El MCP `comfyui`: las herramientas con que un agente pide a Sloth un video generado localmente con ComfyUI.
 * Habla con la API de Sloth (SLOTH_URL) y corre por stdio con el Node de Sloth sin dependencias externas.
 */
import { createInterface } from 'node:readline'

const URL_SLOTH = process.env.SLOTH_URL ?? 'http://127.0.0.1:4848'
const ESPERA = 40
const FORMATO = { type: 'string', enum: ['9:16', '16:9', '1:1', '4:3', '3:4'], description: 'La proporción de video; por defecto 9:16 vertical' }

const HERRAMIENTAS = [
  {
    name: 'generar_video_local',
    description: 'Genera un video localmente en la GPU de tu computadora usando ComfyUI (http://127.0.0.1:8188) y guarda el MP4 en `salida`. Totalmente privado, sin costo ni cuotas de API. Con `primerCuadro`, anima una imagen inicial. Si tarda más de 40 s, devuelve un id para esperar con estado_comfyui.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Lo que pasa y se ve en el video generado' },
        formato: FORMATO,
        primerCuadro: { type: 'string', description: 'Ruta absoluta de una imagen (.png o .jpg) para animar como primer fotograma' },
        duracion: { type: 'number', description: 'Duración aproximada en segundos (por defecto 4)' },
        salida: { type: 'string', description: 'Ruta absoluta del archivo .mp4 de destino' }
      },
      required: ['prompt', 'salida']
    }
  },
  {
    name: 'estado_comfyui',
    description: 'Con `id`, espera hasta 40 s al video pedido con generar_video_local e informa si está listo o si falló. Sin `id`, consulta si ComfyUI está abierto y la VRAM disponible de la GPU.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'El id del trabajo devuelto por generar_video_local' }
      }
    }
  }
]

async function pedir(ruta, datos) {
  const r = await fetch(`${URL_SLOTH}${ruta}`, datos ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos) } : {})
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json.error ?? `Sloth respondió ${r.status}`)
  return json
}

function contar(t) {
  if (t.estado === 'lista') {
    return `Listo: ${t.archivo} (generado localmente con ComfyUI; pedido ${t.id}).`
  }
  if (t.estado === 'error') throw new Error(`No se pudo generar con ComfyUI: ${t.error}`)
  return `Sigue ${t.estado === 'en-fila' ? 'esperando su turno' : 'generándose'} en ComfyUI local. Llama a estado_comfyui con id "${t.id}" para esperarlo.`
}

const LLAMADAS = {
  async generar_video_local(datos) {
    const t = await pedir('/api/comfyui/generar', datos)
    return contar(t.estado === 'lista' || t.estado === 'error' ? t : await pedir(`/api/comfyui/trabajos/${t.id}?esperar=${ESPERA}`))
  },
  async estado_comfyui({ id }) {
    if (id) return contar(await pedir(`/api/comfyui/trabajos/${encodeURIComponent(id)}?esperar=${ESPERA}`))
    const e = await pedir('/api/comfyui')
    if (!e.disponible) return `ComfyUI no está disponible: ${e.error ?? 'ábrelo en http://127.0.0.1:8188'}.`
    const gpus = (e.dispositivos ?? []).map((d) => {
      const vram = d.vramLibre ? ` (${Math.round(d.vramLibre / (1024 * 1024 * 1024))} GB VRAM libre)` : ''
      return `${d.nombre}${vram}`
    }).join(', ')
    return `ComfyUI está conectado en ${e.url}.\nDispositivos: ${gpus || 'GPU detectada'}.${e.enFila ? ` Trabajos en cola: ${e.enFila}.` : ' Sin trabajos en cola.'}`
  }
}

const responder = (id, cosa) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...cosa })}\n`)

createInterface({ input: process.stdin }).on('line', async (renglon) => {
  let m
  try {
    m = JSON.parse(renglon)
  } catch {
    return
  }
  if (m.id === undefined) return
  if (m.method === 'initialize')
    return responder(m.id, { result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'comfyui', version: '1.0.0' } } })
  if (m.method === 'ping') return responder(m.id, { result: {} })
  if (m.method === 'tools/list') return responder(m.id, { result: { tools: HERRAMIENTAS } })
  if (m.method === 'tools/call') {
    const llamada = LLAMADAS[m.params?.name]
    if (!llamada) return responder(m.id, { error: { code: -32602, message: `No hay herramienta ${m.params?.name}` } })
    try {
      responder(m.id, { result: { content: [{ type: 'text', text: await llamada(m.params.arguments ?? {}) }] } })
    } catch (e) {
      responder(m.id, { result: { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true } })
    }
    return
  }
  responder(m.id, { error: { code: -32601, message: `No sé hacer ${m.method}` } })
})