# IA Local en Sloth (Ollama y ComfyUI)

Sloth permite ejecutar inteligencia artificial de forma 100 % local en la computadora del usuario, sin costos de suscripción, sin enviar datos a la nube y sin gastar créditos de API.

---

## 1. Ollama: Modelos de lenguaje locales

Ollama ([ollama.com](https://ollama.com)) permite correr modelos de lenguaje abiertos (Llama, Mistral, Qwen, DeepSeek, Phi, etc.) directamente en tu CPU o GPU.

### Cómo funciona
- **Dirección local**: Sloth se conecta por defecto a `http://127.0.0.1:11434` (configurable en Opciones o `data/agentes.json`).
- **Descubrimiento automático**: al listar proveedores o abrir el selector de modelos, Sloth consulta `GET /api/tags` o `GET /v1/models` (`server/ollama.ts`) y detecta todos los modelos que tengas instalados en Ollama (`ollama pull <modelo>`).
- **Identificadores**: cada modelo lleva el prefijo `ollama:` (por ejemplo `ollama:llama3.2:latest`, `ollama:qwen2.5-coder:7b`).
- **Motor de ejecución**: se integra a través del motor de Claude Code mediante `server/otra-api.ts` y `server/ollama.ts`, utilizando la capa compatible con la API de OpenAI/v1 de Ollama.
- **Privacidad y costo**: sin costo alguno, sin cuotas ni límites de uso, y con total confidencialidad de los hilos de trabajo.

---

## 2. ComfyUI: Generación local de video e imágenes

ComfyUI ([github.com/comfyanonymous/ComfyUI](https://github.com/comfyanonymous/ComfyUI)) permite generar videos en la tarjeta gráfica local sin depender de Google Flow ni Meta Muse.

### Cómo funciona
- **Dirección local**: se conecta a la instancia local de ComfyUI en `http://127.0.0.1:8188` (`shared/comfyui.ts`, `server/comfyui/index.ts`).
- **Comprobación de estado**: Sloth verifica periódicamente la salud de ComfyUI mediante `/system_stats` y `/queue`, reportando versión de Python, tarjetas gráficas detectadas, VRAM libre/total y trabajos en cola.
- **Construcción de grafos**: `construirWorkflowVideo` arma dinámicamente el pipeline de nodos de ComfyUI para generar video según la proporción elegida:
  - `9:16` (576×1024)
  - `16:9` (1024×576)
  - `1:1` (768×768)
  - `4:3` (896×672)
  - `3:4` (672×896)
  Admite animación a partir de un primer fotograma (`primerCuadro`) con nodos `LoadImage`, o workflows personalizados definidos en el pedido.

### Herramientas MCP para agentes
El servidor MCP `comfyui` (`server/comfyui/mcp.mjs`) expone a los agentes dos herramientas:
1. `generar_video_local`:
   - Parámetros: `prompt` (descripción), `salida` (ruta absoluta del MP4), `formato` (opcional, por omisión 9:16), `primerCuadro` (opcional, imagen inicial para animar), `duracion` (en segundos).
   - Genera el video en segundo plano. Si la generación supera los 40 segundos, retorna un identificador de trabajo para esperar de forma asíncrona.
2. `estado_comfyui`:
   - Con `id`: consulta y espera el estado de un trabajo en curso (espera activa hasta 40 segundos por llamada).
   - Sin `id`: devuelve el estado general de ComfyUI (si está activo, modelos de GPU y VRAM disponible).

### Uso en las skills de video
Documentado también en `skills/video-base/FLOW.md`. Cuando ComfyUI está disponible, los estilos de video pueden recurrir a la generación local para clips y fondos sin agotar cuotas externas.
