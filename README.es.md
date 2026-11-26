<div align="center">

# claude-foreman

**Convierte a Claude Code en el capataz de tus herramientas de programación con IA.**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [हिन्दी](README.hi.md) · **Español** · [Français](README.fr.md)

</div>

![Claude Code × todos los modelos: Claude Code dirige a GPT, Claude, DeepSeek, Gemini y más](docs/images/banner.en.png)

foreman es un plugin para Claude Code. Claude Code sigue planificando, decidiendo y revisando cada resultado, mientras que la programación, las segundas opiniones y las revisiones de código pasan a Codex, opencode, pi, agy, CodeBuddy o cualquier modelo con una API compatible con OpenAI, según tu configuración. Sigues hablando con Claude Code como siempre; no hay comandos nuevos que aprender.

## Características

- **Claude Code revisa el trabajo.** Lee cada diff que devuelve un agente, ejecuta las pruebas y lo devuelve si no está bien.
- **Varios modelos en una misma conversación.** Modelos de distintos proveedores debaten un diseño o revisan un cambio juntos, cada uno desde su propio ángulo, y Claude Code evalúa cada punto por sus méritos.
- **Tu propia cuota.** Los agentes usan tu plan de Codex, tu suscripción de opencode o tu crédito de API, no el límite de Claude Code.
- **A la medida de cada tarea.** Cada paso recibe un nivel del 0 al 3: lo pequeño lo hace Claude Code, lo más grande va a los agentes que elegiste para ese nivel.
- **Tú tienes el control.** Los puntos de pausa deciden cuándo Claude Code se detiene a preguntarte, y tus notas sobre los puntos fuertes de cada modelo orientan a quién se asigna cada trabajo.
- **Todo a la vista.** Cada asignación indica el modelo y el esfuerzo de razonamiento, y un panel web en vivo muestra el progreso, el consumo y el coste de cada modelo.

![Una conversación en el panel web: cuatro modelos debatiendo a la vez, con el consumo de cada uno debajo](docs/images/board-conversation.webp)

## Agentes compatibles

| Agente | Debates y revisiones | Trabajo práctico | Notas |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ solo lectura | ✅ | Recomendado; el único para generar imágenes |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ solo lectura | ✅ edit o shell | Da acceso a modelos de muchos proveedores |
| [pi](https://github.com/earendil-works/pi) | ✅ solo lectura | ✅ edit o shell | Da acceso a modelos de muchos proveedores |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ solo lectura | ✅ edit o shell | Verificado en Windows 11 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ solo lectura | ✅ edit o shell | Verificado en Windows 11 con Git for Windows |
| API compatible con OpenAI | ✅ | — | DeepSeek, Kimi, MiMo y otros |

Sin ningún agente configurado, el plugin sigue funcionando y Claude Code lo hace todo.

## Inicio rápido

**Requisitos:** [Claude Code](https://claude.com/claude-code), Node.js 18+ y Git 2.25+, además de cualquiera de los agentes anteriores, instalado y con la sesión iniciada.

**1. Instala.** Un solo plugin, `foreman`, en inglés o en chino; el idioma se elige durante la configuración. ¿Venías de `foreman-en`? Consulta [Upgrading to 2.0](docs/guide.md#upgrading-to-20).

- **App de escritorio de Claude (recomendado):** descarga `foreman.plugin` de la [última versión](https://github.com/DaydayupV/claude-foreman/releases/latest) y súbelo como plugin.
- **Marketplace:**

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. Configura.** Ejecuta `/foreman:setup` en Claude Code. Pregunta qué idioma usar, detecta las herramientas de tu equipo, propone una configuración y te indica qué archivos puedes editar tú mismo.

**3. Trabaja como siempre.** Pide a Claude Code lo que necesites, por ejemplo: «Añade un filtro por fecha a la exportación de pedidos y cúbrelo con pruebas». En cada paso decide si debatir, delegar o revisar, y al final te cuenta quién hizo qué.

## Cómo funciona

Cada petición pasa por tres tipos de pasos, y cada uno recibe su propio nivel:

- **Debatir** cuando hay opciones reales que sopesar: varios modelos proponen de forma independiente y Claude Code decide.
- **Ejecutar** el trabajo: los cambios pequeños los hace Claude Code, los más grandes van a un agente.
- **Revisar** antes de entregar un cambio arriesgado: otros modelos lo revisan en una sesión nueva y Claude Code comprueba cada hallazgo contra el código.

Qué agentes atienden cada nivel, cuántos participan y quién debe participar se define en tu configuración. Consulta la [guía de usuario](docs/guide.md#how-it-works) (en inglés) para más detalles.

## Documentación

- [Guía de usuario](docs/guide.md) (en inglés; también en [简体中文](docs/guide.zh-CN.md)): agentes, configuración, puntos de pausa, notas de modelos, el panel web, seguridad y actualización
- [Notas de versión](https://github.com/DaydayupV/claude-foreman/releases)
- [Vídeo de presentación](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## Contribuir

Las issues y pull requests son bienvenidas. Las instrucciones de las skills están en inglés y en chino, en `foreman/locales/`: cambia ambos idiomas en la misma pull request y ejecuta `npm test` y `node tools/check-package.mjs` antes de enviarla. Consulta [Development](docs/guide.md#development) en la guía de usuario y [tests/README.md](tests/README.md).

## Licencia

[MIT](LICENSE)
