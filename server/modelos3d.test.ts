import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { modelos3d } from './modelos3d.ts'

/** Pide la lista y da los ids que trae. */
async function ids(api: ReturnType<typeof modelos3d>['api']) {
  let cuerpo = ''
  const res = { writeHead: () => res, end: (t: string) => (cuerpo = t) } as unknown as ServerResponse
  await api({} as IncomingMessage, res, new URL('http://x/api/modelos3d'))
  return (JSON.parse(cuerpo) as { modelos: { id: string }[] }).modelos.map((m) => m.id).sort()
}

const ficha = (nombre: string) => JSON.stringify({ nombre, descripcion: '', etiquetas: [], exporta: [], usa: [] })

test('la lista se guarda armada y se vuelve a armar cuando cambia la biblioteca', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'modelos3d-'))
  let cerrar = () => {}
  try {
    mkdirSync(join(raiz, 'modelos', 'caja'), { recursive: true })
    writeFileSync(join(raiz, 'modelos', 'caja', 'modelo.json'), ficha('Caja'))
    const biblioteca = modelos3d(raiz)
    const { api } = biblioteca
    cerrar = biblioteca.cerrar
    assert.deepEqual(await ids(api), ['caja'])
    mkdirSync(join(raiz, 'modelos', 'reloj'))
    writeFileSync(join(raiz, 'modelos', 'reloj', 'modelo.json'), ficha('Reloj'))
    // El aviso de la carpeta llega un momento después.
    let vistos: string[] = []
    for (let i = 0; i < 40 && vistos.length < 2; i++) {
      await new Promise((ok) => setTimeout(ok, 50))
      vistos = await ids(api)
    }
    assert.deepEqual(vistos, ['caja', 'reloj'])
  } finally {
    cerrar()
    rmSync(raiz, { recursive: true, force: true })
  }
})

test('el visor solo da archivos de su carpeta: ni carpetas ni lo de fuera', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'modelos3d-'))
  try {
    mkdirSync(join(raiz, 'visor', 'js'), { recursive: true })
    writeFileSync(join(raiz, 'visor', 'index.html'), '<!doctype html>')
    writeFileSync(join(raiz, 'secreto.txt'), 'no')
    const { api } = modelos3d(raiz)
    const pide = async (ruta: string) => {
      let estado = 0
      const res = { writeHead: (s: number) => ((estado = s), res), end: () => res, setHeader: () => res, on: () => res, once: () => res, emit: () => true, write: () => true } as unknown as ServerResponse
      await api({ headers: {} } as IncomingMessage, res, new URL(`http://x${ruta}`))
      return estado
    }
    assert.equal(await pide('/api/modelos3d/visor/js'), 404)
    assert.equal(await pide('/api/modelos3d/visor/'), 404)
    assert.equal(await pide('/api/modelos3d/visor/..%2Fsecreto.txt'), 404)
    assert.equal(await pide('/api/modelos3d/visor/no-esta.js'), 404)
    assert.equal(await pide('/api/modelos3d/visor/%E0%A4%A'), 404)
    assert.equal(await pide('/api/modelos3d/visor/%00'), 404)
  } finally {
    rmSync(raiz, { recursive: true, force: true })
  }
})

test('DELETE /api/modelos3d/:id borra el modelo, actualiza la lista y el visor, y protege plantillas y rutas', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'modelos3d-'))
  let cerrar = () => {}
  try {
    // Modelos normales
    mkdirSync(join(raiz, 'modelos', 'caja'), { recursive: true })
    writeFileSync(join(raiz, 'modelos', 'caja', 'modelo.json'), ficha('Caja'))
    mkdirSync(join(raiz, 'modelos', 'reloj'), { recursive: true })
    writeFileSync(join(raiz, 'modelos', 'reloj', 'modelo.json'), ficha('Reloj'))

    // Plantilla del sistema
    mkdirSync(join(raiz, 'plantilla', 'moneda'), { recursive: true })
    writeFileSync(join(raiz, 'plantilla', 'moneda', 'modelo.json'), ficha('Moneda'))

    // Visor con los modelos
    mkdirSync(join(raiz, 'visor'), { recursive: true })
    writeFileSync(join(raiz, 'visor', 'lista.json'), JSON.stringify({ ids: ['caja', 'reloj'] }))

    const biblioteca = modelos3d(raiz)
    const { api } = biblioteca
    cerrar = biblioteca.cerrar

    assert.deepEqual(await ids(api), ['caja', 'reloj'])

    const borrar = async (ruta: string) => {
      let estado = 0
      let cuerpo = ''
      const res = {
        writeHead: (s: number) => ((estado = s), res),
        end: (t?: string) => {
          if (t) cuerpo = t
          return res
        },
      } as unknown as ServerResponse
      await api({ method: 'DELETE' } as IncomingMessage, res, new URL(`http://x${ruta}`))
      return { estado, cuerpo: cuerpo ? JSON.parse(cuerpo) : null }
    }

    // Path traversal y nombres no válidos
    assert.equal((await borrar('/api/modelos3d')).estado, 400)
    assert.equal((await borrar('/api/modelos3d/')).estado, 400)
    assert.equal((await borrar('/api/modelos3d/..invalido')).estado, 400)
    assert.equal((await borrar('/api/modelos3d/visor')).estado, 400)
    assert.equal((await borrar('/api/modelos3d/caja%20invalida')).estado, 400)

    // No se pueden borrar plantillas del sistema
    const rPlantilla = await borrar('/api/modelos3d/moneda')
    assert.equal(rPlantilla.estado, 403)
    assert.equal(existsSync(join(raiz, 'plantilla', 'moneda')), true)

    // Modelo inexistente
    assert.equal((await borrar('/api/modelos3d/fantasma')).estado, 404)

    // Borrado exitoso de modelo
    const rCaja = await borrar('/api/modelos3d/caja')
    assert.equal(rCaja.estado, 200)
    assert.equal(rCaja.cuerpo.ok, true)
    assert.equal(existsSync(join(raiz, 'modelos', 'caja')), false)

    // La lista se actualiza inmediatamente (sin esperar watcher)
    assert.deepEqual(await ids(api), ['reloj'])

    // El visor actualizó lista.json
    const visorLista = JSON.parse(readFileSync(join(raiz, 'visor', 'lista.json'), 'utf8'))
    assert.deepEqual(visorLista.ids, ['reloj'])
  } finally {
    cerrar()
    rmSync(raiz, { recursive: true, force: true })
  }
})
