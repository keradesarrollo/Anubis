"""Contrato público: modelos sin iconos no requieren Phosphor; pedir un icono sí."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("modelos.py")
SALIDA = 'pieza: import { Pieza } from "../modelos/pieza";\n'


class ModelosCLI(unittest.TestCase):
    def setUp(self):
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name)
        self.biblioteca = self.raiz / "biblioteca"
        explicativo = self.raiz / "video-explicativo" / "plantilla"
        explicativo.mkdir(parents=True)
        for f in ("package.json", "package-lock.json", "tsconfig.json", "remotion.config.ts"):
            (explicativo / f).write_text("{}", encoding="utf-8")
        scripts = self.biblioteca / "scripts"
        scripts.mkdir(parents=True)
        self.script = scripts / "modelos.py"
        self.script.write_bytes(SCRIPT.read_bytes())
        (self.biblioteca / "categorias.json").write_text('[{"nombre":"Objetos"}]', encoding="utf-8")
        (self.biblioteca / "comun.tsx").write_text("// común de prueba\n", encoding="utf-8")
        self.modelo = self.biblioteca / "modelos" / "pieza"
        self.modelo.mkdir(parents=True)
        self.ficha([])
        (self.modelo / "pieza.tsx").write_text("export const Pieza = () => null;\n", encoding="utf-8")
        self.proyecto = self.raiz / "video"
        self.proyecto.mkdir()
        (self.proyecto / "package.json").write_text('{}', encoding="utf-8")

    def ficha(self, iconos):
        (self.modelo / "modelo.json").write_text(
            json.dumps({"usa": [], "iconos": iconos, "exporta": ["Pieza"]}), encoding="utf-8")

    def ejecutar(self, *args):
        return subprocess.run(
            [sys.executable, "-B", "-X", "utf8", str(self.script), *args],
            cwd=self.proyecto, capture_output=True, text=True, encoding="utf-8")

    def test_usar_sin_iconos(self):
        archivos = self.modelo / "archivos"
        archivos.mkdir()
        (archivos / "geometria.bin").write_bytes(b"geometria de prueba")
        r = self.ejecutar("usar", "pieza")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, SALIDA, ""))
        for nombre in ("pieza.tsx", "comun.tsx"):
            origen = self.modelo if nombre == "pieza.tsx" else self.biblioteca
            self.assertEqual((self.proyecto / "src/modelos" / nombre).read_bytes(), (origen / nombre).read_bytes())
        self.assertEqual((self.proyecto / "public/modelos/pieza/geometria.bin").read_bytes(), (archivos / "geometria.bin").read_bytes())
        self.assertFalse((self.proyecto / "public/iconos").exists())

    def test_iconos_sin_phosphor_no_cambia_archivos(self):
        antes = {str(p.relative_to(self.raiz)): p.read_bytes() for p in self.raiz.rglob("*") if p.is_file()}
        r = self.ejecutar("iconos", "heart")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (
            1, "", "No está @phosphor-icons/core en node_modules: npm i @phosphor-icons/core\n"))
        self.assertEqual(antes, {str(p.relative_to(self.raiz)): p.read_bytes() for p in self.raiz.rglob("*") if p.is_file()})

    def test_usar_con_iconos_sigue_copiando_svg(self):
        self.ficha(["heart"])
        assets = self.proyecto / "node_modules/@phosphor-icons/core/assets/fill"
        assets.mkdir(parents=True)
        (assets / "heart-fill.svg").write_text('<svg fill="currentColor"><path/></svg>', encoding="utf-8")
        r = self.ejecutar("usar", "pieza")
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, SALIDA, ""))
        self.assertEqual((self.proyecto / "public/iconos/heart.svg").read_text(encoding="utf-8"), '<svg><path/></svg>')

    def hacer_glb(self, datos: dict) -> bytes:
        b = json.dumps(datos).encode("utf-8")
        p = (4 - len(b) % 4) % 4
        b += b" " * p
        largo = 20 + len(b)
        return b"glTF" + (2).to_bytes(4, "little") + largo.to_bytes(4, "little") + len(b).to_bytes(4, "little") + b"JSON" + b

    def test_importar_glb_con_animaciones(self):
        glb_bytes = self.hacer_glb({"asset": {"version": "2.0"}, "animations": [{"name": "Caminar"}, {"name": "Correr"}]})
        origen = self.raiz / "personaje.glb"
        origen.write_bytes(glb_bytes)
        proy_prueba = self.raiz / "proy_import"
        r = self.ejecutar("importar", str(origen), "--nombre", "Personaje", "--categoria", "Objetos", "--proyecto", str(proy_prueba), "--sin-modulos")
        self.assertEqual(r.returncode, 0, f"{r.stderr}\n{r.stdout}")
        modelo_dir = self.biblioteca / "modelos" / "personaje"
        self.assertTrue((modelo_dir / "modelo.json").exists())
        ficha = json.loads((modelo_dir / "modelo.json").read_text(encoding="utf-8"))
        self.assertEqual(ficha.get("animaciones"), ["Caminar", "Correr"])
        self.assertEqual(ficha.get("actua"), "animacion")
        self.assertIn("animado", ficha.get("etiquetas", []))
        self.assertIn("reproduce sus animaciones", ficha.get("hace", []))
        tsx = (modelo_dir / "personaje.tsx").read_text(encoding="utf-8")
        self.assertIn("THREE.AnimationMixer", tsx)
        self.assertIn("mixer.setTime(frame / fps)", tsx)
        self.assertIn("useCurrentFrame()", tsx)
        self.assertIn("useVideoConfig()", tsx)
        self.assertIn("objeto.animations = gltf.animations", tsx)

    def test_importar_glb_sin_animaciones(self):
        glb_bytes = self.hacer_glb({"asset": {"version": "2.0"}})
        origen = self.raiz / "estatua.glb"
        origen.write_bytes(glb_bytes)
        proy_prueba = self.raiz / "proy_estatua"
        r = self.ejecutar("importar", str(origen), "--nombre", "Estatua", "--categoria", "Objetos", "--proyecto", str(proy_prueba), "--sin-modulos")
        self.assertEqual(r.returncode, 0, f"{r.stderr}\n{r.stdout}")
        modelo_dir = self.biblioteca / "modelos" / "estatua"
        self.assertTrue((modelo_dir / "modelo.json").exists())
        ficha = json.loads((modelo_dir / "modelo.json").read_text(encoding="utf-8"))
        self.assertNotIn("animaciones", ficha)
        self.assertNotIn("animado", ficha.get("etiquetas", []))
        tsx = (modelo_dir / "estatua.tsx").read_text(encoding="utf-8")
        self.assertIn("rotation={[0, THREE.MathUtils.degToRad((giro * frame) / fps), 0]}", tsx)


if __name__ == "__main__":
    unittest.main()
