/**
 * ComfyUI (comfyanonymous/ComfyUI): generación de video e imágenes localmente en la computadora del usuario.
 * Se comunica con el servidor local de ComfyUI (por defecto en http://127.0.0.1:8188) mediante su API HTTP y WebSocket.
 */

export const URL_COMFYUI = 'http://127.0.0.1:8188'

export const FORMATOS_COMFYUI = ['9:16', '16:9', '1:1', '4:3', '3:4'] as const
export type FormatoComfyUI = (typeof FORMATOS_COMFYUI)[number]

export const RESOLUCIONES_COMFYUI: Record<string, { width: number; height: number }> = {
  '9:16': { width: 576, height: 1024 },
  '16:9': { width: 1024, height: 576 },
  '1:1': { width: 768, height: 768 },
  '4:3': { width: 896, height: 672 },
  '3:4': { width: 672, height: 896 }
}

export interface PedidoComfyUIVideo {
  prompt: string
  formato?: string
  primerCuadro?: string
  salida: string
  duracion?: number
  fps?: number
  workflow?: Record<string, unknown>
}

export interface TrabajoComfyUI {
  id: string
  estado: 'en-fila' | 'generando' | 'lista' | 'error'
  promptId?: string
  archivo?: string
  progreso?: number
  nodoActual?: string
  error?: string
  iniciado?: number
  terminado?: number
}

export interface DispositivoComfyUI {
  nombre: string
  vramLibre?: number
  vramTotal?: number
  torchVramLibre?: number
}

export interface EstadoComfyUI {
  disponible: boolean
  url: string
  dispositivos?: DispositivoComfyUI[]
  enFila?: number
  versionPython?: string
  error?: string
}

/**
 * Arma un grafo de nodos compatible con /prompt de ComfyUI para generación de video.
 * Si se pasa un workflow personalizado, lo usa; si no, arma un pipeline estándar de generación.
 */
export function construirWorkflowVideo(pedido: PedidoComfyUIVideo): Record<string, unknown> {
  if (pedido.workflow && Object.keys(pedido.workflow).length > 0) {
    return pedido.workflow
  }

  const formato = pedido.formato && RESOLUCIONES_COMFYUI[pedido.formato] ? pedido.formato : '9:16'
  const res = RESOLUCIONES_COMFYUI[formato]
  const fps = pedido.fps ?? 16
  const fotogramas = Math.max(16, Math.round((pedido.duracion ?? 4) * fps))

  const tieneImagen = Boolean(pedido.primerCuadro)

  // Grafo estándar de ComfyUI (compatible con pipelines de video como SVD, Wan o AnimateDiff)
  const grafo: Record<string, unknown> = {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: 'v1-5-pruned-emaonly.safetensors'
      }
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: pedido.prompt,
        clip: ['1', 1]
      }
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: 'blurry, low quality, distorted, artifacts, bad anatomy, deformed',
        clip: ['1', 1]
      }
    }
  }

  if (tieneImagen) {
    grafo['4'] = {
      class_type: 'LoadImage',
      inputs: {
        image: pedido.primerCuadro
      }
    }
    grafo['5'] = {
      class_type: 'VAEEncode',
      inputs: {
        pixels: ['4', 0],
        vae: ['1', 2]
      }
    }
  } else {
    grafo['5'] = {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: res.width,
        height: res.height,
        batch_size: fotogramas
      }
    }
  }

  grafo['6'] = {
    class_type: 'KSampler',
    inputs: {
      seed: Math.floor(Math.random() * 1_000_000_000),
      steps: 20,
      cfg: 7,
      sampler_name: 'euler',
      scheduler: 'normal',
      denoise: 1.0,
      model: ['1', 0],
      positive: ['2', 0],
      negative: ['3', 0],
      latent_image: ['5', 0]
    }
  }

  grafo['7'] = {
    class_type: 'VAEDecode',
    inputs: {
      samples: ['6', 0],
      vae: ['1', 2]
    }
  }

  grafo['8'] = {
    class_type: 'VHS_VideoCombine',
    inputs: {
      images: ['7', 0],
      frame_rate: fps,
      loop_count: 0,
      filename_prefix: 'Sloth_ComfyUI',
      format: 'video/h264-mp4',
      pingpong: false,
      save_output: true
    }
  }

  return grafo
}