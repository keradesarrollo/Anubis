import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { construirWorkflowVideo, RESOLUCIONES_COMFYUI } from '../shared/comfyui.ts'
import { comfyui, verificarComfyUI } from './comfyui/index.ts'

test('construirWorkflowVideo genera nodos estándar para texto a video', () => {
  const grafo = construirWorkflowVideo({
    prompt: 'Un astronauta flotando en el espacio',
    formato: '16:9',
    duracion: 3,
    fps: 16,
    salida: '/tmp/test.mp4'
  })

  assert.ok(grafo['1']) // CheckpointLoaderSimple
  assert.equal((grafo['2'] as any).inputs.text, 'Un astronauta flotando en el espacio') // Prompt positivo
  assert.ok((grafo['3'] as any).inputs.text.includes('blurry')) // Negative prompt
  assert.equal((grafo['5'] as any).class_type, 'EmptyLatentImage')
  assert.equal((grafo['5'] as any).inputs.width, RESOLUCIONES_COMFYUI['16:9'].width)
  assert.equal((grafo['5'] as any).inputs.height, RESOLUCIONES_COMFYUI['16:9'].height)
  assert.equal((grafo['6'] as any).class_type, 'KSampler')
  assert.equal((grafo['8'] as any).class_type, 'VHS_VideoCombine')
  assert.equal((grafo['8'] as any).inputs.format, 'video/h264-mp4')
})

test('construirWorkflowVideo con primerCuadro usa LoadImage y VAEEncode', () => {
  const grafo = construirWorkflowVideo({
    prompt: 'Una fruta bailando',
    primerCuadro: 'C:\\fotos\\manzana.png',
    formato: '9:16',
    salida: '/tmp/video.mp4'
  })

  assert.equal((grafo['4'] as any).class_type, 'LoadImage')
  assert.equal((grafo['4'] as any).inputs.image, 'C:\\fotos\\manzana.png')
  assert.equal((grafo['5'] as any).class_type, 'VAEEncode')
})

test('verificarComfyUI detecta servidor activo con sus estadísticas de GPU', async () => {
  const server: Server = createServer((req, res) => {
    if (req.url === '/system_stats') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          system: { os: 'windows', python_version: '3.11.5' },
          devices: [{ name: 'NVIDIA GeForce RTX 4080', vram_free: 12884901888, vram_total: 17179869184 }]
        })
      )
    } else if (req.url === '/queue') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ queue_running: [], queue_pending: [1] }))
    } else {
      res.writeHead(404).end()
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  const urlPrueba = `http://127.0.0.1:${port}`

  try {
    const estado = await verificarComfyUI(urlPrueba)
    assert.equal(estado.disponible, true)
    assert.equal(estado.versionPython, '3.11.5')
    assert.equal(estado.enFila, 1)
    assert.equal(estado.dispositivos?.length, 1)
    assert.equal(estado.dispositivos?.[0].nombre, 'NVIDIA GeForce RTX 4080')
  } finally {
    server.close()
  }
})

test('verificarComfyUI reporta disponible false cuando el puerto no responde', async () => {
  // Puerto efímero cerrado
  const estado = await verificarComfyUI('http://127.0.0.1:59999')
  assert.equal(estado.disponible, false)
  assert.match(estado.error ?? '', /ComfyUI no responde/)
})

test('comfyui maneja ciclo completo: generar, polling y descarga de video', async () => {
  const dirTmp = mkdtempSync(join(tmpdir(), 'sloth-cui-test-'))
  const archivoSalida = join(dirTmp, 'resultado.mp4')

  const promptIdPrueba = 'prompt-uuid-456'
  const mockVideoBuffer = Buffer.from('fake-mp4-video-content-from-comfyui')

  // Servidor mock de ComfyUI
  const serverComfy: Server = createServer((req, res) => {
    if (req.url === '/prompt' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: promptIdPrueba, number: 1 }))
    } else if (req.url === `/history/${promptIdPrueba}`) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          [promptIdPrueba]: {
            status: { status_str: 'success', completed: true },
            outputs: {
              '8': {
                videos: [{ filename: 'test_video_0001.mp4', subfolder: '', type: 'output' }]
              }
            }
          }
        })
      )
    } else if (req.url?.startsWith('/view')) {
      res.writeHead(200, { 'content-type': 'video/mp4' })
      res.end(mockVideoBuffer)
    } else {
      res.writeHead(404).end()
    }
  })

  await new Promise<void>((resolve) => serverComfy.listen(8188, '127.0.0.1', () => resolve()))

  try {
    const instancia = comfyui(dirTmp)

    // Crear solicitud simulada para /api/comfyui/generar
    let cuerpoRespuesta = ''
    const resMock = {
      writeHead: () => {},
      end: (data: string) => {
        cuerpoRespuesta = data
      },
      setHeader: () => {}
    } as any

    const reqMock = {
      method: 'POST',
      url: '/api/comfyui/generar',
      headers: { 'content-type': 'application/json' },
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from(
          JSON.stringify({
            prompt: 'Video de prueba con ComfyUI',
            salida: archivoSalida,
            formato: '9:16'
          })
        )
      }
    } as any

    const atendido = await instancia.api(reqMock, resMock, '/api/comfyui/generar')
    assert.equal(atendido, true)

    const trabajoCreado = JSON.parse(cuerpoRespuesta)
    assert.ok(trabajoCreado.id)
    assert.ok(trabajoCreado.estado === 'en-fila' || trabajoCreado.estado === 'generando')

    // Esperar a que la ejecución de fondo termine
    const limite = Date.now() + 5000
    while (Date.now() < limite) {
      const t = instancia.trabajos.get(trabajoCreado.id)
      if (t?.estado === 'lista' || t?.estado === 'error') break
      await new Promise((r) => setTimeout(r, 200))
    }

    const trabajoFinal = instancia.trabajos.get(trabajoCreado.id)
    assert.equal(trabajoFinal?.estado, 'lista')
    assert.equal(trabajoFinal?.archivo, archivoSalida)

    assert.ok(existsSync(archivoSalida))
    const leido = readFileSync(archivoSalida)
    assert.deepEqual(leido, mockVideoBuffer)
  } finally {
    serverComfy.close()
    rmSync(dirTmp, { recursive: true, force: true })
  }
})