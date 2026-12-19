<div align="center">

# claude-foreman

**Convierte a Claude Code en el capataz de todas tus herramientas de programación con IA.**

Claude Code planifica el trabajo y verifica cada resultado, mientras delega la programación, los debates multimodelo y las revisiones independientes a GPT, Gemini, DeepSeek y otros modelos.

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-Hans.md) · [繁體中文](README.zh-Hant.md) · [हिन्दी](README.hi.md) · **Español** · [Français](README.fr.md)

</div>

![Claude Code × todos los modelos: Claude Code dirige a GPT, Claude, DeepSeek, Gemini y más](docs/images/banner.en.png)

**foreman** es un plugin de código abierto para Claude Code. No es un simple enrutador de prompts que reenvía tareas a ciegas, sino que mantiene a **Claude Code al volante**: sigue planificando, clasificando cada paso, verificando cada entrega y tomando las decisiones finales, mientras delega los bloques grandes de código, las segundas opiniones, las revisiones independientes y la generación de imágenes a **Codex, opencode, pi, Agy, CodeBuddy** o cualquier modelo con una API compatible con OpenAI, según tu configuración.

Sigues hablando con Claude Code como siempre; no hay comandos nuevos que aprender.

## Características principales

- **Claude Code vigila la calidad.** Lee cada diff que devuelve un agente, ejecuta las pruebas reales y devuelve el trabajo si no cumple el estándar. Los puntos de debate y los hallazgos de revisión se contrastan con el código fuente, se descartan los falsos positivos y se decide por evidencia, no por mayoría de votos.
- **Varios modelos en una misma conversación.** Reúne modelos de distintos proveedores dentro de una sola sesión de Claude Code para debatir diseños o revisar código en paralelo — con roles derivados del propio tema, segunda ronda de crítica cruzada y una plaza adicional de huecos para revisiones de alto riesgo.
- **Usa tus propias cuotas y ahorra la de Claude.** La programación delegada, los debates y las revisiones consumen tu plan de Codex, tus cuentas de opencode / pi / Agy / CodeBuddy o tu crédito de API, sin gastar tu cuota de Claude Code.
- **Niveles 0–3 y enrutamiento por fortalezas.** Cada paso se evalúa por criterio y riesgo: los cambios pequeños los resuelve Claude Code al instante, y el trabajo mayor se asigna según tu configuración, el enrutamiento por escenarios y tus «notas de modelos», con división en paralelo para tareas grandes.
- **Control y límites de seguridad en tus manos.** Siete puntos de pausa configurables deciden cuándo Claude Code se detiene a preguntarte; los debates y revisiones son estrictamente de solo lectura; la ejecución práctica se aísla mediante sandbox o niveles explícitos `edit` / `shell`, con una instantánea git independiente para rastrear cada cambio.
- **Transparencia total + panel visual en vivo.** Cada asignación detalla el modelo, el esfuerzo de razonamiento y el motivo; sigue el trabajo en la vista de terminal dividida o en el panel web en tiempo real («mapa estelar + conversación»), con velocidad, consumo de tokens y coste estimado.

![Una conversación en el panel web: cuatro modelos debatiendo a la vez, con la velocidad, los tokens y el coste de cada uno debajo](docs/images/board-conversation.webp)

<details>
<summary>Desplegar: Vista de mapa estelar del panel web (resumen en vivo de varias conversaciones)</summary>

Cada conversación de Claude Code de las últimas 24 horas en tu equipo aparece como una galaxia y los agentes activos orbitan a su alrededor, mostrando de un vistazo el estado y el consumo de todas tus sesiones.

![Mapa estelar del panel web: una galaxia por conversación, con la lista de conversaciones, consumo y coste debajo](docs/images/board-universe.webp)

</details>

## Cómo funciona

En lugar de imponer una tubería rígida, Claude Code divide cada petición en pasos y entra en el módulo que toca en cada momento (**Debatir**, **Ejecutar** y **Revisar** se combinan y repiten en cualquier orden; por ejemplo: «Debatir → Ejecutar → Revisar → Debatir un problema de diseño detectado → Corregir»):

> Leyenda: Morado = Claude Code (planificación / decisión / verificación) | Verde = Agentes externos | Ámbar = Flujo y puntos de pausa

```mermaid
flowchart TD
    User(["Tú: pides lo que necesitas<br/>Sin comandos nuevos que aprender"]) --> CC["Claude Code (Capataz · Control total)<br/>Divide en pasos y asigna nivel (0–3)"]

    CC -->|"Nivel 0 · Propio"| Self["Claude Code lo resuelve<br/>Sin llamar modelos externos"]
    CC -->|"Niveles 1–3 · Diseñar"| D1
    CC -->|"Niveles 1–3 · Construir"| R1
    CC -->|"Niveles 1–3 · Riesgo"| V1

    subgraph Discuss ["① Debatir Discuss · Solo lectura"]
        D1["Varios modelos proponen aparte<br/>N2–3: roles y crítica cruzada"] --> D2["Claude Code decide por evidencia<br/>Escribe acta de decisión"]
    end

    subgraph Run ["② Ejecutar Run · Escritura controlada"]
        R1["Delegado por config y fortalezas<br/>Soporta paralelo e imágenes"] --> R2["Claude Code revisa diff y pruebas<br/>Devuelve si no cumple"]
        R2 -.->|"Rehacer"| R1
    end

    subgraph Review ["③ Revisar Review · Sesión nueva solo lectura"]
        V1["Otros modelos revisan en limpio<br/>Alto riesgo añade plaza extra"] --> V2["Claude Code valida en el código<br/>Descarta falsos positivos y corrige"]
    end

    Self --> Gate
    D2 --> Gate
    R2 --> Gate
    V2 --> Gate

    Gate{"¿Quedan pasos?<br/>(Pausa para confirmar si está activo)"}
    Gate -->|"Siguiente etapa<br/>(Orden libre)"| CC
    Gate -->|"Todo listo"| Done(["Informe final<br/>Quién hizo qué · Pruebas · Tokens y coste"])

    style Discuss fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style Run fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style Review fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3

    classDef io fill:#E0F2FE,stroke:#0284C7,color:#0C4A6E,stroke-width:1.5px
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F,stroke-width:1.5px

    class User,Done io
    class CC,Self,D2,R2,V2 claude
    class D1,R1,V1 agent
    class Gate gate
```

### Referencia rápida de niveles 0–3

El nivel se asigna según **criterio y riesgo**, no solo por líneas modificadas (renombrar 20 archivos siguiendo una lista es Nivel 1; cambiar contratos entre módulos o depurar una causa raíz desconocida es Nivel 3):

| Nivel | Debatir Discuss (incertidumbre y coste de errar) | Ejecutar Run (criterio y diseño) | Revisar Review (riesgo del cambio) |
|---|---|---|---|
| **Nivel 0** | Enfoque claro o ya decidido → Propio | Cambio pequeño puntual, más rápido hacerlo directo → Propio | Docs, estilos o cambios pequeños/bajo riesgo con tests → Solo verificación |
| **Nivel 1** `simple` | Pregunta puntual que requiere segunda opinión | Método cerrado, apenas exige criterio | Cambios extensos pero mecánicos |
| **Nivel 2** `normal` | Varias opciones a comparar, impacto acotado | Hay especificación, toca diseñar detalles locales | Funcionalidades y correcciones habituales más grandes |
| **Nivel 3** `complex` | Complejo, incierto y caro de revertir | Causa desconocida, varios módulos o alto impacto | Toca dinero, datos, concurrencia, permisos o seguridad |

> Qué agentes atienden cada nivel, cuántas plazas participan, quién es obligatorio y qué niveles resuelve Claude Code se controla todo desde tu configuración.

<details>
<summary>Desplegar: Flujos detallados de cada módulo (incluye modo roles y flujo de imágenes)</summary>

#### ① Debatir (Discuss)

```mermaid
flowchart TD
    D0{"Asignar nivel por incertidumbre<br/>y coste de equivocarse"}
    D0 -->|"Nivel 0"| DSelf["Claude Code decide directamente"]
    D0 -->|"Nivel 1 · simple"| D1["Pedir segunda opinión a 1 modelo"]
    D0 -->|"Niveles 2–3 · normal / complex"| DMode{"Elegir modo de debate"}
    DMode -->|"Modo normal"| DNorm["Mismo encargo en paralelo<br/>Propuestas independientes"]
    DMode -->|"Modo roles"| DRole["Derivar roles del tema<br/>Asignar plazas por capacidad"] --> DCard["Cada modelo propone<br/>desde su rol"]
    D1 --> DDecide
    DNorm --> DCross["Si hay desacuerdos reales<br/>Ronda 2 de crítica cruzada"]
    DCard --> DCross
    DCross --> DDecide["Claude Code valida evidencia y decide<br/>(Acta de decisión en debates multimodelo)"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class D0,DSelf,DMode,DRole,DDecide claude
    class D1,DNorm,DCard,DCross agent
```

#### ② Ejecutar (Run: código y flujo de imágenes)

```mermaid
flowchart TD
    R0{"Tipo de trabajo"}
    R0 -->|"Planificación / verificación / decisión"| RHost["Claude Code lo hace directo"]
    R0 -->|"Código / scripts / UI / textos"| RLevel
    R0 -->|"Ilustraciones / sprites / vectores"| IRoute

    subgraph CodeFlow ["Código y ejecución general"]
        RLevel{"Asignar nivel por criterio<br/>y coste de error"}
        RLevel -->|"Nivel 0"| RZero["Claude Code edita directo"]
        RLevel -->|"Niveles 1–3"| RPick{"Elegir según config<br/>y notas de modelos"}
        RPick -->|"Se elige Claude Code"| RZero
        RPick -->|"Agente externo"| RRun["Delegar a agente externo<br/>Dividir en paralelo si es grande"]
        RRun --> RCheck["Claude Code revisa diff<br/>y ejecuta verificación real"]
        RCheck -.->|"No cumple: 1 retrabajo<br/>luego Claude toma el relevo"| RRun
    end

    subgraph ImgFlow ["Flujo de imágenes (sin niveles)"]
        IRoute["Diálogo para elegir ruta<br/>Mapa de bits / Híbrido / Vector / Código"] --> IGen["El módulo de imagen genera o dibuja<br/>(Aprobación antes de recortar piezas)"]
        IGen --> IAsset["assets quita fondo, recorta piezas<br/>crea manifiesto y hoja de contacto"]
        IAsset --> ICheck["Claude Code inspecciona capturas<br/>y reproduce animaciones completas"]
        ICheck -.->|"No cumple: ajustar y regenerar<br/>Tú decides tras 3 intentos sin mejora"| IGen
    end

    style CodeFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style ImgFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class R0,RHost,RLevel,RZero,RPick,RCheck,IRoute,IAsset,ICheck claude
    class RRun,IGen agent
```

#### ③ Revisar (Review)

```mermaid
flowchart LR
    V0{"Asignar nivel según riesgo"}
    V0 -->|"Nivel 0 (bajo riesgo)"| VSelf["Basta la verificación de Claude Code<br/>Sin revisión externa"]
    V0 -->|"Niveles 1–3"| VNew["Otros modelos revisan en sesión nueva<br/>Nivel complejo añade plaza de huecos"]
    VNew --> VFix["Claude Code contrasta con el código<br/>Descarta falsos positivos · corrige y valida"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class V0,VSelf,VFix claude
    class VNew agent
```

</details>

Consulta la [guía de usuario · How it works](docs/guide.md#how-it-works) (en inglés) para ver el modelo completo de planificación, roles y escenarios.

## Agentes compatibles

| Agente | Debates y revisiones | Trabajo práctico | Notas |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ solo lectura | ✅ con sandbox | **Recomendado**; cubre todo tipo de tareas y es el único para generar imágenes |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ solo lectura | ✅ `edit` / `shell` | Da acceso a modelos de múltiples proveedores (incluido OpenCode Go) |
| [pi](https://github.com/earendil-works/pi) | ✅ solo lectura | ✅ `edit` / `shell` | Da acceso a modelos de múltiples proveedores, con guardia de escritura al proyecto |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ solo lectura | ✅ `edit` / `shell` | Controlado por un hook guardia que solo se carga en las ejecuciones de foreman; requiere agy 1.5.30+; verificado en Windows 11 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ solo lectura | ✅ `edit` / `shell` | Controlado mediante hook guardia inyectado; verificado en Windows 11 con Git for Windows |
| API compatible con OpenAI | ✅ | — | DeepSeek, Kimi, GLM, Qwen, MiMo y más (Claude Code adjunta los archivos relevantes) |

> Puedes configurar varios modelos del mismo tipo de agente; incluso sin ningún agente configurado, el plugin funciona y Claude Code se encarga de todo.

## Inicio rápido

**Requisitos:** [Claude Code](https://claude.com/claude-code), Node.js 18+, Git 2.25+, además de cualquiera de los agentes anteriores instalado y con la sesión iniciada.

### 1. Instala el plugin

Desde la versión 1.4 hay un único plugin, `foreman`, con inglés y chino simplificado incluidos (el idioma se elige en la configuración). ¿Venías de `foreman-en`? Consulta [Upgrading to 1.4](docs/guide.md#upgrading-to-14).

- **App de escritorio de Claude (recomendado):** descarga `foreman.plugin` desde la [última versión](https://github.com/DaydayupV/claude-foreman/releases/latest) y súbelo como plugin (la vista en vivo se abre sola en el panel de terminal tras cada asignación).
- **Marketplace / Claude Code CLI:**

  ```text
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

### 2. Ejecuta el asistente de configuración

Dentro de Claude Code, ejecuta:

```text
/foreman:setup
```

Pregunta qué idioma prefieres, detecta las herramientas, modelos y niveles de esfuerzo disponibles en tu equipo, genera una configuración sugerida y tus notas de modelos, y lista los archivos que puedes editar por tu cuenta.

### 3. Trabaja como siempre

Pide a Claude Code lo que necesites en lenguaje natural, por ejemplo:

> «Añade un filtro por fecha a la exportación de pedidos y cúbrelo con pruebas.»

En cada paso decide si debatir, delegar o revisar, y al terminar te informa quién hizo qué, cómo se verificó y cuál fue el coste.

Cuando quieras invocar una etapa de forma explícita, también dispones de `/foreman:discuss`, `/foreman:run`, `/foreman:review`, `/foreman:watch`, `/foreman:status` y `/foreman:config`.

## Documentación y recursos

- [Guía de usuario completa](docs/guide.md) (en inglés; también en [简体中文](docs/guide.zh-Hans.md)): agentes, configuración, puntos de pausa, debates por roles, escenarios, notas de modelos, flujo de imágenes, panel web, seguridad y actualización
- [Notas de versión](https://github.com/DaydayupV/claude-foreman/releases)
- [Vídeo de presentación](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## Contribuir

Las issues y pull requests son bienvenidas.

Las instrucciones de las skills se mantienen en inglés y en chino simplificado dentro de `foreman/locales/`: actualiza ambos idiomas en la misma pull request y ejecuta las comprobaciones antes de enviarla:

```bash
npm test
node tools/check-package.mjs
```

Consulta [Development](docs/guide.md#development) en la guía de usuario y [tests/README.md](tests/README.md).

## Licencia

[MIT](LICENSE)
