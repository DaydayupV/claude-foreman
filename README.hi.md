<div align="center">

# claude-foreman

**Claude Code को अपने AI कोडिंग टूल्स का फ़ोरमैन बनाइए।**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · **हिन्दी** · [Español](README.es.md) · [Français](README.fr.md)

</div>

![Claude Code × सभी मॉडल: Claude Code, GPT, Claude, DeepSeek, Gemini और अन्य मॉडलों को निर्देश देता है](docs/images/banner.en.png)

foreman, Claude Code के लिए एक प्लगइन है। योजना बनाना, फ़ैसले लेना और हर नतीजे की जाँच करना Claude Code के ही ज़िम्मे रहता है, जबकि असली कोडिंग, दूसरी राय और कोड रिव्यू का काम आपके कॉन्फ़िग के अनुसार Codex, opencode, pi, agy, CodeBuddy या OpenAI-संगत API वाले किसी भी मॉडल को सौंपा जाता है। आप Claude Code से पहले की तरह ही बात करते रहते हैं; कोई नया कमांड सीखने की ज़रूरत नहीं।

## विशेषताएँ

- **Claude Code काम की जाँच करता है।** वह एजेंट से लौटा हर diff पढ़ता है, टेस्ट चलाता है, और काम सही न हो तो उसे वापस भेज देता है।
- **एक ही बातचीत में कई मॉडल।** अलग-अलग कंपनियों के मॉडल मिलकर किसी डिज़ाइन पर चर्चा करते हैं या किसी बदलाव का रिव्यू करते हैं, हर एक अपने नज़रिए से, और Claude Code हर बात को उसकी दलील के आधार पर परखता है।
- **आपका अपना कोटा।** एजेंट आपके Codex प्लान, opencode सब्सक्रिप्शन या API क्रेडिट पर चलते हैं, Claude Code की सीमा पर नहीं।
- **काम के हिसाब से स्तर।** हर चरण को 0 से 3 तक का स्तर मिलता है: छोटे काम Claude Code ख़ुद करता है, बड़े काम उस स्तर के लिए आपके चुने एजेंटों को जाते हैं।
- **नियंत्रण आपके हाथ में।** पॉज़ पॉइंट तय करते हैं कि Claude Code कब रुककर आपसे पूछे, और हर मॉडल की ख़ूबियों पर आपके नोट्स तय करते हैं कि कौन-सा काम किसे मिले।
- **सब कुछ नज़र में।** हर हैंडऑफ़ में मॉडल और रीज़निंग का स्तर लिखा होता है, और एक लाइव वेब बोर्ड हर मॉडल की प्रगति, खपत और लागत दिखाता है।

![वेब बोर्ड पर एक बातचीत: चार मॉडल एक साथ चर्चा कर रहे हैं, नीचे हर एक की खपत दिख रही है](docs/images/board-conversation.webp)

## समर्थित एजेंट

| एजेंट | चर्चा और रिव्यू | असली काम (कोडिंग) | टिप्पणी |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ केवल पढ़ना | ✅ | सुझाया गया; इमेज बनाने का काम सिर्फ़ इसी को जाता है |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ केवल पढ़ना | ✅ edit या shell | कई कंपनियों के मॉडल तक पहुँच |
| [pi](https://github.com/earendil-works/pi) | ✅ केवल पढ़ना | ✅ edit या shell | कई कंपनियों के मॉडल तक पहुँच |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ केवल पढ़ना | ✅ edit या shell | Windows 11 पर जाँचा गया |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ केवल पढ़ना | ✅ edit या shell | Windows 11 और Git for Windows के साथ जाँचा गया |
| OpenAI-संगत API | ✅ | — | DeepSeek, Kimi, MiMo आदि |

कोई भी एजेंट सेट न हो, तब भी प्लगइन काम करता है और सारा काम Claude Code ख़ुद करता है।

## जल्दी शुरू करें

**ज़रूरतें:** [Claude Code](https://claude.com/claude-code), Node.js 18+ और Git 2.25+, साथ में ऊपर दिए एजेंटों में से कोई भी, इंस्टॉल और लॉग-इन किया हुआ।

**1. इंस्टॉल करें।** एक ही प्लगइन है, `foreman`, अंग्रेज़ी या चीनी में; भाषा सेटअप के दौरान चुनी जाती है। पहले `foreman-en` इस्तेमाल करते थे? [Upgrading to 2.0](docs/guide.md#upgrading-to-20) देखें।

- **Claude डेस्कटॉप ऐप (सुझाया गया):** [नवीनतम रिलीज़](https://github.com/DaydayupV/claude-foreman/releases/latest) से `foreman.plugin` डाउनलोड करें और उसे प्लगइन के रूप में अपलोड करें।
- **मार्केटप्लेस:**

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. सेटअप करें।** Claude Code में `/foreman:setup` चलाएँ। यह पूछता है कि कौन-सी भाषा इस्तेमाल करनी है, आपकी मशीन पर मौजूद टूल्स ढूँढता है, एक कॉन्फ़िग सुझाता है, और बताता है कि आप कौन-सी फ़ाइलें ख़ुद बदल सकते हैं।

**3. हमेशा की तरह काम करें।** Claude Code से अपनी ज़रूरत बताइए, जैसे "ऑर्डर एक्सपोर्ट में तारीख़ का फ़िल्टर जोड़ो और उसके टेस्ट भी लिखो।" हर चरण पर वह तय करता है कि चर्चा करनी है, काम सौंपना है या रिव्यू करवाना है, और अंत में बताता है कि किसने क्या किया।

## यह कैसे काम करता है

हर अनुरोध तीन तरह के चरणों से गुज़रता है, और हर चरण का स्तर अलग से तय होता है:

- **चर्चा**, जब तौलने लायक़ कई विकल्प हों: कई मॉडल अलग-अलग प्रस्ताव देते हैं, फिर Claude Code फ़ैसला करता है।
- **काम**: छोटे बदलाव Claude Code ख़ुद करता है, बड़े काम किसी एजेंट को जाते हैं।
- **रिव्यू**, किसी जोखिम भरे बदलाव को सौंपने से पहले: दूसरे मॉडल नए सेशन में उसका रिव्यू करते हैं, और Claude Code हर बिंदु को कोड से मिलाकर जाँचता है।

हर स्तर का काम कौन-से एजेंट लेंगे, कितने शामिल होंगे और किसका होना ज़रूरी है, यह सब आपके कॉन्फ़िग में तय होता है। विस्तार के लिए [यूज़र गाइड](docs/guide.md#how-it-works) (अंग्रेज़ी में) देखें।

## दस्तावेज़

- [यूज़र गाइड](docs/guide.md) (अंग्रेज़ी में; [简体中文](docs/guide.zh-CN.md) में भी): एजेंट, कॉन्फ़िगरेशन, पॉज़ पॉइंट, मॉडल नोट्स, वेब बोर्ड, सुरक्षा और अपग्रेड
- [रिलीज़ नोट्स](https://github.com/DaydayupV/claude-foreman/releases)
- [परिचय वीडियो](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## योगदान

Issues और pull requests का स्वागत है। skills के निर्देश अंग्रेज़ी और चीनी दोनों में `foreman/locales/` में हैं: दोनों भाषाओं को एक ही pull request में बदलें, और भेजने से पहले `npm test` और `node tools/check-package.mjs` चलाएँ। यूज़र गाइड का [Development](docs/guide.md#development) हिस्सा और [tests/README.md](tests/README.md) देखें।

## लाइसेंस

[MIT](LICENSE)
