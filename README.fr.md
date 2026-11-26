<div align="center">

# claude-foreman

**Faites de Claude Code le chef d'équipe de vos outils de programmation IA.**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · **Français**

</div>

![Claude Code × tous les modèles : Claude Code dirige GPT, Claude, DeepSeek, Gemini et d'autres](docs/images/banner.en.png)

foreman est un plugin pour Claude Code. Claude Code continue de planifier, de décider et de vérifier chaque résultat, tandis que l'écriture du code, les seconds avis et les revues de code sont confiés à Codex, opencode, pi, agy, CodeBuddy ou à tout modèle doté d'une API compatible OpenAI, selon votre configuration. Vous continuez à parler à Claude Code comme d'habitude ; aucune nouvelle commande à apprendre.

## Fonctionnalités

- **Claude Code vérifie le travail.** Il lit chaque diff rendu par un agent, lance les tests et renvoie le travail s'il ne convient pas.
- **Plusieurs modèles dans une même conversation.** Des modèles de fournisseurs différents discutent d'une conception ou relisent une modification ensemble, chacun sous son propre angle, et Claude Code juge chaque point sur le fond.
- **Votre propre quota.** Les agents utilisent votre abonnement Codex, votre abonnement opencode ou votre crédit API, pas votre allocation Claude Code.
- **Adapté à chaque tâche.** Chaque étape reçoit un niveau de 0 à 3 : Claude Code s'occupe lui-même des petites choses, les plus importantes vont aux agents choisis pour ce niveau.
- **Vous gardez la main.** Les points de pause déterminent quand Claude Code s'arrête pour vous consulter, et vos notes sur les points forts de chaque modèle orientent les attributions.
- **Tout est visible.** Chaque délégation indique le modèle et l'effort de raisonnement, et un tableau de bord web en direct affiche la progression, la consommation et le coût de chaque modèle.

![Une conversation sur le tableau de bord web : quatre modèles discutent en même temps, avec la consommation de chacun en dessous](docs/images/board-conversation.webp)

## Agents pris en charge

| Agent | Discussions et revues | Travail concret | Remarques |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ lecture seule | ✅ | Recommandé ; le seul pour la génération d'images |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ lecture seule | ✅ edit ou shell | Donne accès aux modèles de nombreux fournisseurs |
| [pi](https://github.com/earendil-works/pi) | ✅ lecture seule | ✅ edit ou shell | Donne accès aux modèles de nombreux fournisseurs |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ lecture seule | ✅ edit ou shell | Vérifié sous Windows 11 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ lecture seule | ✅ edit ou shell | Vérifié sous Windows 11 avec Git for Windows |
| API compatible OpenAI | ✅ | — | DeepSeek, Kimi, MiMo et d'autres |

Sans aucun agent configuré, le plugin fonctionne quand même et Claude Code fait tout lui-même.

## Démarrage rapide

**Prérequis :** [Claude Code](https://claude.com/claude-code), Node.js 18+ et Git 2.25+, plus n'importe lequel des agents ci-dessus, installé et connecté.

**1. Installer.** Un seul plugin, `foreman`, en anglais ou en chinois ; la langue se choisit pendant la configuration. Vous utilisiez `foreman-en` ? Voir [Upgrading to 2.0](docs/guide.md#upgrading-to-20).

- **Application de bureau Claude (recommandé) :** téléchargez `foreman.plugin` depuis la [dernière version](https://github.com/DaydayupV/claude-foreman/releases/latest) et importez-le comme plugin.
- **Marketplace :**

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. Configurer.** Lancez `/foreman:setup` dans Claude Code. Il demande quelle langue utiliser, détecte les outils de votre machine, propose une configuration et liste les fichiers que vous pouvez modifier vous-même.

**3. Travailler comme d'habitude.** Demandez à Claude Code ce dont vous avez besoin, par exemple : « Ajoute un filtre par date à l'export des commandes et couvre-le par des tests. » À chaque étape, il décide s'il faut discuter, déléguer ou faire relire, et vous indique à la fin qui a fait quoi.

## Fonctionnement

Chaque demande passe par trois types d'étapes, chacune avec son propre niveau :

- **Discuter** quand il y a de vraies options à peser : plusieurs modèles proposent chacun de leur côté, puis Claude Code tranche.
- **Exécuter** le travail : Claude Code fait lui-même les petites modifications, les plus importantes vont à un agent.
- **Relire** avant de livrer une modification risquée : d'autres modèles la relisent dans une nouvelle session, et Claude Code vérifie chaque remarque dans le code.

Quels agents prennent chaque niveau, combien participent et lesquels sont obligatoires : tout est défini dans votre configuration. Consultez le [guide de l'utilisateur](docs/guide.md#how-it-works) (en anglais) pour les détails.

## Documentation

- [Guide de l'utilisateur](docs/guide.md) (en anglais ; aussi en [简体中文](docs/guide.zh-CN.md)) : agents, configuration, points de pause, notes sur les modèles, tableau de bord web, sécurité et mises à jour
- [Notes de version](https://github.com/DaydayupV/claude-foreman/releases)
- [Vidéo de présentation](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## Contribuer

Les issues et pull requests sont les bienvenues. Les instructions des skills existent en anglais et en chinois, dans `foreman/locales/` : modifiez les deux langues dans la même pull request, et lancez `npm test` et `node tools/check-package.mjs` avant de l'envoyer. Voir [Development](docs/guide.md#development) dans le guide de l'utilisateur et [tests/README.md](tests/README.md).

## Licence

[MIT](LICENSE)
