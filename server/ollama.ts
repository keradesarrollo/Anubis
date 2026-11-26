import type { CuentaClaude, Model } from '../shared/types.ts'
import { direccionGuardada, entornoClaudeCon, llaveDe, llaveGuardada } from './acceso.ts'

/**
 * Ollama (ollama.com) en la computadora de cada quien, con el mismo Claude Code de Sloth, como DeepSeek y FreeLLMAPI.
 * Ollama corre de forma local (por defecto en http://127.0.0.1:11434) y no requiere llaves de pago ni conexión a internet
 * para ejecutar modelos abiertos (Llama, Mistral, Qwen, DeepSeek, etc.).
 *
 * Los ids llevan prefijo (`ollama:llama3.2:latest`).
 */

export const OLLAMA_DEFAULT_URL = 'http://127.0.0.1:11434'
export const SIN_LLAVE_OLLAMA = 'Ollama debe estar abierto en http://127.0.0.1:11434 o en la dirección configurada.'

/** Retorna la dirección configurada para Ollama o la local por defecto. */
export const direccionOllama = () => direccionGuardada('ollama') || OLLAMA_DEFAULT_URL

/** `ollama:llama3.2:latest` -> `llama3.2:latest`. */
export const modeloOllama = (model: string) => model.replace(/^ollama:/, '')

export interface ModeloOllamaTag {
  name: string
  model?: string
  size?: number
  digest?: string
  details?: {
    parent_model?: string
    format?: string
    family?: string
    families?: string[]
    parameter_size?: string
    quantization_level?: string
  }
}

export interface CatalogoOllama {
  models?: ModeloOllamaTag[]
  data?: { id: string }[]
}

/**
 * Convierte la lista de modelos de Ollama al formato de modelos de Sloth.
 */
export function modelosDe(data: CatalogoOllama): Model[] {
  if (Array.isArray(data.models) && data.models.length > 0) {
    return data.models.map((m) => {
      const nombre = m.name || m.model || 'desconocido'
      const detalle = m.details?.parameter_size ? ` (${m.details.parameter_size})` : ''
      return {
        id: `ollama:${nombre}`,
        label: `Ollama · ${nombre}${detalle}`,
        efforts: []
      }
    })
  }
  if (Array.isArray(data.data) && data.data.length > 0) {
    return data.data.map((m) => ({
      id: `ollama:${m.id}`,
      label: `Ollama · ${m.id}`,
      efforts: []
    }))
  }
  return []
}

/**
 * Consulta la lista de modelos instalados en Ollama (/api/tags o /v1/models).
 */
export async function catalogo(direccion = direccionOllama()): Promise<Model[] | null> {
  const dir = direccion.replace(/\/+$/, '')
  try {
    const res = await fetch(`${dir}/api/tags`, { signal: AbortSignal.timeout(3000) })
    if (res.ok) {
      const json = (await res.json()) as CatalogoOllama
      return modelosDe(json)
    }
  } catch {}

  try {
    const res = await fetch(`${dir}/v1/models`, { signal: AbortSignal.timeout(3000) })
    if (res.ok) {
      const json = (await res.json()) as CatalogoOllama
      return modelosDe(json)
    }
  } catch {}

  return null
}

/** Modelos disponibles de Ollama: lista vacía si Ollama no está respondiendo. */
export async function modelosOllama(): Promise<Model[]> {
  const modelos = await catalogo()
  return modelos ?? []
}

/**
 * Configuración de entorno para que Claude Code hable con la API local de Ollama.
 */
export function entornoOllama(model: string, effort?: string): Record<string, string> {
  const direccion = direccionOllama()
  const llave = llaveGuardada('ollama') || 'ollama'
  return entornoClaudeCon({
    direccion,
    llave,
    modelo: modeloOllama(model),
    effort
  })
}

/**
 * Comprueba el estado de conexión de Ollama local o remoto.
 */
export async function cuentaOllama(): Promise<CuentaClaude> {
  const direccion = direccionOllama()
  let donde = '127.0.0.1:11434'
  try {
    donde = new URL(direccion).host
  } catch {}

  const modelos = await catalogo(direccion)
  if (modelos) {
    return {
      conectada: true,
      quien: `Ollama local · en ${donde} (${modelos.length} ${modelos.length === 1 ? 'modelo' : 'modelos'})`,
      llave: llaveDe('ollama')
    }
  }

  return {
    conectada: false,
    error: `Ollama no responde en ${donde}. Ábrelo en tu computadora para usar sus modelos locales.`,
    llave: llaveDe('ollama')
  }
}