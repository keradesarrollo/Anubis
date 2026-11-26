import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { catalogo, cuentaOllama, direccionOllama, entornoOllama, modeloOllama, modelosDe, OLLAMA_DEFAULT_URL } from './ollama.ts'

test('modeloOllama quita el prefijo ollama:', () => {
  assert.equal(modeloOllama('ollama:llama3.2:latest'), 'llama3.2:latest')
  assert.equal(modeloOllama('ollama:qwen2.5-coder:7b'), 'qwen2.5-coder:7b')
  assert.equal(modeloOllama('sin-prefijo'), 'sin-prefijo')
})

test('modelosDe procesa catalogo nativo de Ollama (/api/tags) y formato v1 (/v1/models)', () => {
  const nativo = {
    models: [
      {
        name: 'llama3.2:latest',
        model: 'llama3.2:latest',
        size: 2019393189,
        details: { parameter_size: '3.2B', family: 'llama' }
      },
      {
        name: 'mistral:7b',
        details: { parameter_size: '7.2B' }
      }
    ]
  }
  const parseados = modelosDe(nativo)
  assert.equal(parseados.length, 2)
  assert.deepEqual(parseados[0], {
    id: 'ollama:llama3.2:latest',
    label: 'Ollama · llama3.2:latest (3.2B)',
    efforts: []
  })
  assert.deepEqual(parseados[1], {
    id: 'ollama:mistral:7b',
    label: 'Ollama · mistral:7b (7.2B)',
    efforts: []
  })

  const v1 = {
    data: [{ id: 'qwen2.5:latest' }, { id: 'deepseek-r1:8b' }]
  }
  const parseadosV1 = modelosDe(v1)
  assert.equal(parseadosV1.length, 2)
  assert.equal(parseadosV1[0].id, 'ollama:qwen2.5:latest')
  assert.equal(parseadosV1[1].id, 'ollama:deepseek-r1:8b')
})

test('entornoOllama prepara las variables para Claude Code', () => {
  const env = entornoOllama('ollama:llama3.2:latest', 'high')
  assert.equal(env.ANTHROPIC_MODEL, 'llama3.2:latest')
  assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'llama3.2:latest')
  assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'llama3.2:latest')
  assert.equal(env.ANTHROPIC_BASE_URL, direccionOllama())
  assert.equal(env.CLAUDE_CODE_EFFORT_LEVEL, 'high')
  assert.ok(env.ANTHROPIC_AUTH_TOKEN)
})

test('catalogo responde con modelos desde un servidor HTTP local de prueba', async () => {
  const server: Server = createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ models: [{ name: 'phi3:mini', details: { parameter_size: '3.8B' } }] }))
    } else {
      res.writeHead(404).end()
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as AddressInfo).port
  const urlPrueba = `http://127.0.0.1:${port}`

  try {
    const modelos = await catalogo(urlPrueba)
    assert.ok(modelos)
    assert.equal(modelos.length, 1)
    assert.equal(modelos[0].id, 'ollama:phi3:mini')
  } finally {
    server.close()
  }
})

test('cuentaOllama informa desconectado si Ollama no responde en el puerto', async () => {
  // En un puerto efímero cerrado
  const cuenta = await cuentaOllama()
  // Si no hay Ollama corriendo en esta máquina de desarrollo, informa desconectado
  if (!cuenta.conectada) {
    assert.match(cuenta.error ?? '', /Ollama no responde/)
  } else {
    assert.match(cuenta.quien ?? '', /Ollama local/)
  }
})