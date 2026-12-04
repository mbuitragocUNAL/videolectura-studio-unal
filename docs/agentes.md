# Ayuda de un agente (opcional)

[← Volver al inicio](../README.md)

El estudio ya dice qué sigue: la línea **Sigue** bajo los pasos muestra lo
siguiente que hay que hacer (grabar un párrafo, revisar una toma, renderizar,
mirar el video, completar la descripción) con un botón que lleva ahí. Eso no
usa inteligencia artificial.

Si además quieres que un agente te explique en qué vas o por qué falló algo,
el estudio se puede conectar a uno por **MCP**, el protocolo con el que
Claude y otros asistentes usan herramientas externas. El agente lo pones tú,
con tu cuenta. El estudio no guarda claves de ningún asistente ni le envía
nada a nadie por su cuenta.

> **Antes de usarlo, revisa las reglas del curso.** Los lineamientos (3.3.2)
> no permiten usar inteligencia artificial en las actividades académicas sin
> una excepción por escrito del profesor. Pregúntale antes de usar un agente
> para tu videolectura.

## Qué puede hacer el agente

| Herramienta | Qué hace |
|---|---|
| `estado` | Dónde va la lectura: párrafos que faltan, avisos de las tomas, si el video está al día y el siguiente paso. |
| `parrafo` | El texto de un párrafo, su cita y la toma que usa el video. |
| `tomas` | Las tomas, con sus cortes y avisos (satura, sin cita, texto saltado). |
| `transcripcion` | Lo que Whisper oyó en una toma, palabra por palabra con su segundo. |
| `video` | Si el video está al día, sus capítulos y, si el render falló, el error y su registro. |
| `cortar`, `quitar_corte` | Cortar un tramo de una toma o quitar un corte. Un corte que se trague una cita se rechaza, igual que en Montar. |
| `usar_toma` | Hacer que el video use otra toma del párrafo. |
| `escuchar_toma` | Transcribir una toma con Whisper. |
| `renderizar` | Arrancar el render. |

Ninguna herramienta borra tomas. Tu asistente te pide permiso antes de usar
las que cambian algo.

El agente también puede leer esta guía (los recursos `videolectura://docs/…`)
y trae tres instrucciones listas: **¿Qué sigo?**, **Revisar el montaje** y
**¿Por qué falló el render?**

## Conectarlo

El estudio tiene que estar abierto (`./estudio abrir …`).

**Claude Code:**

```bash
claude mcp add --transport http videolectura http://localhost:8100/mcp
```

**Claude Desktop:** en Configuración, Desarrollador, Editar configuración,
agrega el servidor dentro de `mcpServers` y reinicia la aplicación:

```json
{
  "mcpServers": {
    "videolectura": {
      "command": "docker",
      "args": ["exec", "-i", "estoc-studio", "/app/studio", "mcp"]
    }
  }
}
```

**Otro asistente:** cualquiera que hable MCP por HTTP usa la dirección
`http://localhost:8100/mcp`. Si solo lanza programas, usa el comando
`docker exec -i estoc-studio /app/studio mcp`.

Luego pídele, por ejemplo, «¿qué sigo con mi videolectura?».

## Seguridad

- Solo responde en tu computador (`localhost`) y rechaza pedidos que vengan
  de otras páginas web.
- Las tomas no salen del estudio. El agente ve sus palabras y sus datos, no
  el audio.
