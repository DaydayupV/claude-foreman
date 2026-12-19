<div align="center">

# claude-foreman

**Faites de Claude Code le chef d'équipe de tous vos outils de programmation IA.**

Claude Code planifie le travail et vérifie chaque résultat, tout en déléguant le code, les discussions multi-modèles et les revues indépendantes à GPT, Gemini, DeepSeek et bien d'autres.

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-Hans.md) · [繁體中文](README.zh-Hant.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · **Français**

</div>

![Claude Code × tous les modèles : Claude Code dirige GPT, Claude, DeepSeek, Gemini et d'autres](docs/images/banner.en.png)

**foreman** est un plugin open source pour Claude Code. Loin d'un simple routeur qui relaie des prompts à l'aveugle, il laisse **Claude Code aux commandes** : planification, évaluation des niveaux, vérification des résultats et arbitrage final lui restent acquis, tandis que les gros développements, les seconds avis, les revues indépendantes et la génération d'images sont confiés à **Codex, opencode, pi, Agy, CodeBuddy** ou à tout modèle doté d'une API compatible OpenAI, selon votre configuration.

Vous continuez à parler à Claude Code comme d'habitude — aucune nouvelle commande à apprendre.

## Fonctionnalités clés

- **Claude Code veille à la qualité.** Chaque modification renvoyée par un agent est inspectée diff par diff puis validée par de vrais tests ; si le résultat ne convient pas, le travail repart en reprise. Les avis de discussion et les remarques de revue sont recoupés dans le code source, les faux positifs sont écartés, et les décisions s'appuient sur les preuves plutôt que sur un vote majoritaire.
- **Plusieurs modèles dans une même conversation.** Réunissez des modèles de fournisseurs différents au sein d'une même session Claude Code pour débattre d'une conception ou relire un changement en parallèle — avec attribution dynamique de rôles, critique croisée au second tour et siège de rattrapage pour les revues à haut risque.
- **Vos propres quotas, votre quota Claude préservé.** Le code délégué, les discussions et les revues consomment votre abonnement Codex, vos comptes opencode / pi / Agy / CodeBuddy ou vos crédits API, sans entamer votre quota Claude Code.
- **Niveaux 0 à 3 et routage selon les points forts.** Chaque étape est évaluée selon le jugement et le risque requis : Claude Code traite directement les retouches simples, et confie les tâches plus lourdes aux bons modèles selon votre configuration, vos scénarios et vos « notes sur les modèles », avec découpage en parallèle si nécessaire.
- **Contrôle et garde-fous entre vos mains.** Sept points de pause configurables déterminent quand Claude Code s'arrête pour vous consulter ; discussions et revues restent strictement en lecture seule ; l'exécution pratique est encadrée par bac à sable ou paliers explicites `edit` / `shell`, avec un instantané git indépendant pour tracer chaque modification.
- **Transparence complète + tableau de bord en direct.** Chaque délégation précise le modèle, l'effort de raisonnement et le motif ; suivez l'avancement dans la vue terminal en direct ou sur le tableau de bord web (« carte stellaire + conversation »), avec débit, jetons et coût API estimé en temps réel.

![Une conversation sur le tableau de bord web : quatre modèles discutent en même temps, avec débit, jetons et coût de chacun en dessous](docs/images/board-conversation.webp)

<details>
<summary>Déplier : Vue carte stellaire du tableau de bord web (aperçu multi-conversations en direct)</summary>

Chaque conversation Claude Code des dernières 24 heures sur votre machine apparaît sous forme de galaxie, entourée des agents actifs en orbite, pour suivre d'un coup d'œil l'état et la consommation de toutes vos sessions.

![Carte stellaire du tableau de bord web : une galaxie par conversation, avec la liste des conversations, la consommation et le coût en dessous](docs/images/board-universe.webp)

</details>

## Fonctionnement

Plutôt que d'imposer un pipeline rigide, Claude Code découpe chaque demande en étapes et choisit le module adapté au fil de l'eau (**Discuter**, **Exécuter** et **Relire** se combinent et bouclent librement, par exemple « Discuter → Exécuter → Relire → Discuter d'un défaut de conception repéré → Corriger ») :

> Légende : Violet = Claude Code (planification / arbitrage / vérification) | Vert = Agents externes | Ambre = Enchaînement et points de pause

```mermaid
flowchart TD
    User(["Vous : formulez votre besoin<br/>Aucune nouvelle commande à apprendre"]) --> CC["Claude Code (Chef d'équipe · Aux commandes)<br/>Découpe en étapes et évalue le niveau (0–3)"]

    CC -->|"Niveau 0 · Direct"| Self["Claude Code traite seul<br/>Aucun modèle externe appelé"]
    CC -->|"Niveaux 1–3 · Concevoir"| D1
    CC -->|"Niveaux 1–3 · Réaliser"| R1
    CC -->|"Niveaux 1–3 · Risque"| V1

    subgraph Discuss ["① Discuter Discuss · Lecture seule"]
        D1["Propositions indépendantes<br/>N2–3 : rôles et critique croisée"] --> D2["Claude Code tranche sur preuves<br/>Rédige le compte-rendu"]
    end

    subgraph Run ["② Exécuter Run · Écriture encadrée"]
        R1["Délégué selon config et atouts<br/>Parallélisation et images gérées"] --> R2["Claude Code lit le diff et teste<br/>Renvoie en reprise si besoin"]
        R2 -.->|"Reprise"| R1
    end

    subgraph Review ["③ Relire Review · Nouvelle session lecture seule"]
        V1["Relecture fraîche par d'autres modèles<br/>Siège de rattrapage si haut risque"] --> V2["Claude Code vérifie dans le code<br/>Écarte les faux positifs et corrige"]
    end

    Self --> Gate
    D2 --> Gate
    R2 --> Gate
    V2 --> Gate

    Gate{"Autre étape nécessaire ?<br/>(Pause de confirmation selon config)"}
    Gate -->|"Étape suivante<br/>(Ordre libre)"| CC
    Gate -->|"Terminé"| Done(["Bilan complet<br/>Qui a fait quoi · Tests · Jetons et coût"])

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

### Repères des niveaux 0 à 3

Le niveau dépend du **jugement et du risque**, pas du seul volume de lignes (renommer 20 fichiers d'après une liste relève du niveau 1 ; modifier un contrat entre modules ou diagnostiquer un bug sans cause connue relève du niveau 3) :

| Niveau | Discuter Discuss (incertitude et coût d'erreur) | Exécuter Run (jugement et conception) | Relire Review (risque du changement) |
|---|---|---|---|
| **Niveau 0** | Approche évidente ou déjà décidée → Direct | Retouche ponctuelle plus rapide à faire que décrire → Direct | Docs, style ou petits changements testés à faible risque → Vérification seule |
| **Niveau 1** `simple` | Question ponctuelle demandant un second avis | Méthode figée, peu de jugement requis | Changements volumineux mais mécaniques |
| **Niveau 2** `normal` | Plusieurs options à comparer, portée limitée | Spécification claire, détails locaux à concevoir | Fonctionnalités courantes et correctifs notables |
| **Niveau 3** `complex` | Complexe, incertain, coûteux à défaire | Cause inconnue, multi-modules ou fort enjeu | Touche aux montants, données, concurrence, droits ou sécurité |

> Quels agents couvrent chaque niveau, combien de sièges participent, lesquels sont obligatoires et quels niveaux restent chez Claude Code : tout est piloté par votre configuration.

<details>
<summary>Déplier : Flux détaillés de chaque module (mode rôles et pipeline d'images inclus)</summary>

#### ① Discuter (Discuss)

```mermaid
flowchart TD
    D0{"Évaluer selon l'incertitude<br/>et le coût d'une erreur"}
    D0 -->|"Niveau 0"| DSelf["Claude Code tranche directement"]
    D0 -->|"Niveau 1 · simple"| D1["Demander un second avis à 1 modèle"]
    D0 -->|"Niveaux 2–3 · normal / complex"| DMode{"Choisir le mode de discussion"}
    DMode -->|"Mode normal"| DNorm["Même sujet en parallèle<br/>Propositions indépendantes"]
    DMode -->|"Mode rôles"| DRole["Déduire des rôles du sujet<br/>Affecter selon les capacités"] --> DCard["Chaque modèle propose<br/>selon son angle"]
    D1 --> DDecide
    DNorm --> DCross["En cas de désaccord de fond<br/>Tour 2 de critique croisée"]
    DCard --> DCross
    DCross --> DDecide["Claude Code vérifie les preuves et tranche<br/>(Compte-rendu pour les discussions multi-modèles)"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class D0,DSelf,DMode,DRole,DDecide claude
    class D1,DNorm,DCard,DCross agent
```

#### ② Exécuter (Run : code et pipeline d'images)

```mermaid
flowchart TD
    R0{"Type de tâche"}
    R0 -->|"Planification / contrôle / arbitrage"| RHost["Claude Code s'en charge seul"]
    R0 -->|"Code / scripts / UI / textes"| RLevel
    R0 -->|"Illustrations / sprites / vecteurs"| IRoute

    subgraph CodeFlow ["Code et exécution courante"]
        RLevel{"Évaluer selon le jugement<br/>et le coût d'erreur"}
        RLevel -->|"Niveau 0"| RZero["Claude Code édite directement"]
        RLevel -->|"Niveaux 1–3"| RPick{"Choisir selon la config<br/>et les notes modèles"}
        RPick -->|"Claude Code retenu"| RZero
        RPick -->|"Agent externe"| RRun["Déléguer à un agent externe<br/>Découper en parallèle si vaste"]
        RRun --> RCheck["Claude Code lit le diff<br/>et lance les vérifications réelles"]
        RCheck -.->|"Insuffisant : 1 reprise<br/>puis Claude reprend la main"| RRun
    end

    subgraph ImgFlow ["Pipeline d'images (sans niveaux)"]
        IRoute["Fenêtre de choix de voie<br/>Bitmap / Hybride / Vecteur / Code"] --> IGen["Le module image génère ou dessine<br/>(Validation avant découpage)"]
        IGen --> IAsset["assets détoure, découpe les pièces<br/>crée le manifeste et la planche contact"]
        IAsset --> ICheck["Claude Code inspecte les captures<br/>et rejoue les animations en entier"]
        ICheck -.->|"Insuffisant : ajuster et refaire<br/>À vous de décider après 3 essais sans progrès"| IGen
    end

    style CodeFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style ImgFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class R0,RHost,RLevel,RZero,RPick,RCheck,IRoute,IAsset,ICheck claude
    class RRun,IGen agent
```

#### ③ Relire (Review)

```mermaid
flowchart LR
    V0{"Évaluer selon le risque"}
    V0 -->|"Niveau 0 (faible risque)"| VSelf["Le contrôle de Claude Code suffit<br/>Pas de revue externe"]
    V0 -->|"Niveaux 1–3"| VNew["D'autres modèles relisent dans une nouvelle session<br/>Le niveau complexe ajoute un siège de rattrapage"]
    VNew --> VFix["Claude Code vérifie dans le code source<br/>Écarte les faux positifs · corrige et reteste"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class V0,VSelf,VFix claude
    class VNew agent
```

</details>

Consultez le [guide de l'utilisateur · How it works](docs/guide.md#how-it-works) (en anglais) pour tous les détails sur l'orchestration, les rôles et les scénarios.

## Agents pris en charge

| Agent | Discussions et revues | Travail concret | Remarques |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ lecture seule | ✅ en bac à sable | **Recommandé** ; gère tous les types de tâches et seul agent pour la génération d'images |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ lecture seule | ✅ `edit` / `shell` | Donne accès aux modèles de nombreux fournisseurs (dont OpenCode Go) |
| [pi](https://github.com/earendil-works/pi) | ✅ lecture seule | ✅ `edit` / `shell` | Donne accès aux modèles de nombreux fournisseurs, avec garde d'écriture au projet |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ lecture seule | ✅ `edit` / `shell` | Encadré par un hook garde chargé uniquement dans les exécutions de foreman ; agy 1.5.30+ requis ; vérifié sous Windows 11 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ lecture seule | ✅ `edit` / `shell` | Encadré par un hook garde injecté ; vérifié sous Windows 11 avec Git for Windows |
| API compatible OpenAI | ✅ | — | DeepSeek, Kimi, GLM, Qwen, MiMo et autres (Claude Code joint les fichiers utiles) |

> Vous pouvez configurer plusieurs modèles pour un même type d'agent ; même sans aucun agent configuré, le plugin fonctionne normalement et Claude Code assure tout lui-même.

## Démarrage rapide

**Prérequis :** [Claude Code](https://claude.com/claude-code), Node.js 18+, Git 2.25+, plus n'importe lequel des agents ci-dessus installé et connecté.

### 1. Installer le plugin

Depuis la version 1.4, un seul plugin `foreman` regroupe l'anglais et le chinois simplifié (la langue se choisit lors de la configuration). Vous utilisiez `foreman-en` ? Voir [Upgrading to 1.4](docs/guide.md#upgrading-to-14).

- **Application de bureau Claude (recommandé) :** téléchargez `foreman.plugin` depuis la [dernière version](https://github.com/DaydayupV/claude-foreman/releases/latest) et importez-le comme plugin (la vue en direct s'ouvre automatiquement dans le panneau terminal après chaque délégation).
- **Marketplace / Claude Code CLI :**

  ```text
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

### 2. Lancer l'assistant de configuration

Dans Claude Code, lancez :

```text
/foreman:setup
```

Il vous demande la langue souhaitée, détecte les outils, modèles et niveaux d'effort disponibles sur votre machine, propose une configuration ainsi que vos notes modèles, et liste tous les fichiers que vous pouvez ajuster vous-même.

### 3. Travailler comme d'habitude

Formulez simplement votre demande à Claude Code, par exemple :

> « Ajoute un filtre par date à l'export des commandes et couvre-le par des tests. »

À chaque étape, il décide s'il faut discuter, déléguer ou faire relire, puis récapitule qui a fait quoi, comment le résultat a été vérifié et quel a été le coût.

Pour déclencher une étape explicitement, vous pouvez aussi utiliser `/foreman:discuss`, `/foreman:run`, `/foreman:review`, `/foreman:watch`, `/foreman:status` et `/foreman:config`.

## Documentation et ressources

- [Guide de l'utilisateur complet](docs/guide.md) (en anglais ; aussi en [简体中文](docs/guide.zh-Hans.md)) : agents, configuration, points de pause, discussions à rôles, scénarios, notes sur les modèles, pipeline d'images, tableau de bord web, sécurité et mises à jour
- [Notes de version](https://github.com/DaydayupV/claude-foreman/releases)
- [Vidéo de présentation](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## Contribuer

Les issues et pull requests sont les bienvenues.

Les instructions des skills sont maintenues en anglais et en chinois simplifié dans `foreman/locales/` : modifiez les deux langues dans la même pull request et exécutez les vérifications avant l'envoi :

```bash
npm test
node tools/check-package.mjs
```

Voir [Development](docs/guide.md#development) dans le guide de l'utilisateur et [tests/README.md](tests/README.md).

## Licence

[MIT](LICENSE)
