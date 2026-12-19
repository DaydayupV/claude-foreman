<div align="center">

# claude-foreman

**Claude Code को अपने सभी AI कोडिंग टूल्स का फ़ोरमैन बनाइए।**

योजना बनाना और हर नतीजे की जाँच Claude Code करता है, जबकि असली कोडिंग, मल्टी-मॉडल चर्चा और स्वतंत्र कोड रिव्यू ज़रूरत के हिसाब से GPT, Gemini, DeepSeek आदि मॉडलों को सौंपे जाते हैं।

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-Hans.md) · [繁體中文](README.zh-Hant.md) · **हिन्दी** · [Español](README.es.md) · [Français](README.fr.md)

</div>

![Claude Code × सभी मॉडल: Claude Code, GPT, Claude, DeepSeek, Gemini और अन्य मॉडलों को निर्देश देता है](docs/images/banner.en.png)

**foreman**, Claude Code के लिए एक ओपन-सोर्स प्लगइन है। यह केवल प्रॉम्प्ट आगे भेजने वाला राउटर नहीं है — इसमें **कमान हमेशा Claude Code के हाथ में रहती है**। योजना बनाना, हर चरण का स्तर तय करना, नतीजों की जाँच करना और अंतिम फ़ैसला लेना उसी का काम है; जबकि बड़ी कोडिंग, कई मॉडलों की चर्चा, स्वतंत्र कोड रिव्यू और इमेज जनरेशन आपके कॉन्फ़िग के अनुसार **Codex, opencode, pi, Agy, CodeBuddy** या OpenAI-संगत API वाले किसी भी मॉडल को सौंपे जाते हैं।

आप Claude Code से पहले की तरह ही बात करते रहते हैं — कोई नया कमांड सीखने की ज़रूरत नहीं।

## मुख्य विशेषताएँ

- **Claude Code गुणवत्ता पर कड़ी नज़र रखता है।** एजेंट से लौटा हर बदलाव फ़ाइल-दर-फ़ाइल diff पढ़कर और असली टेस्ट चलाकर जाँचा जाता है — काम सही न हो तो वापस भेज दिया जाता है। चर्चा और रिव्यू के हर बिंदु को सोर्स कोड से मिलाया जाता है, ग़लत चेतावनी हटा दी जाती है और फ़ैसला बहुमत से नहीं बल्कि सबूत के आधार पर होता है।
- **एक ही बातचीत में कई मॉडल।** एक ही Claude Code सेशन में अलग-अलग कंपनियों के मॉडलों को डिज़ाइन पर समानांतर चर्चा या कोड रिव्यू के लिए शामिल करें — विषय के हिसाब से भूमिकाएँ तय करने, दूसरे दौर की क्रॉस-आलोचना और उच्च जोखिम वाले रिव्यू के लिए गैप-सीट के साथ।
- **आपका अपना कोटा, Claude की सीमा सुरक्षित।** सौंपी गई कोडिंग, चर्चा और रिव्यू आपके Codex प्लान, opencode / pi / Agy / CodeBuddy खातों या API क्रेडिट पर चलते हैं, Claude Code के कोटे पर नहीं।
- **कठिनाई और मॉडल की ख़ूबियों के आधार पर स्तर 0–3 रूटिंग।** हर चरण को निर्णय और जोखिम के हिसाब से स्तर मिलता है: छोटे बदलाव Claude Code ख़ुद करता है, बड़े काम आपके कॉन्फ़िग, सीन रूटिंग और "मॉडल नोट्स" के आधार पर सही मॉडल व रीज़निंग स्तर को जाते हैं — बड़े कामों को समानांतर बाँटा भी जा सकता है।
- **नियंत्रण और सुरक्षा सीमाएँ आपके हाथ में।** 7 कॉन्फ़िगर करने योग्य पॉज़ पॉइंट तय करते हैं कि Claude Code कब रुककर आपसे पूछे; चर्चा और रिव्यू केवल पढ़ने के लिए होते हैं; कोडिंग सैंडबॉक्स या स्पष्ट `edit` / `shell` अनुमतियों में चलती है और हर बदलाव को एक अलग git स्नैपशॉट से ट्रैक किया जाता है।
- **पूरी पारदर्शिता + लाइव विज़ुअल बोर्ड।** हर हैंडऑफ़ में मॉडल, रीज़निंग स्तर और कारण लिखा होता है; लाइव टर्मिनल व्यू या रीयल-टाइम वेब बोर्ड ("स्टार मैप + एक बातचीत") में हर मॉडल की गति, प्रगति, टोकन खपत और अनुमानित API लागत देखें।

![वेब बोर्ड पर एक बातचीत: चार मॉडल एक साथ चर्चा कर रहे हैं, नीचे हर एक की गति, टोकन खपत और लागत दिख रही है](docs/images/board-conversation.webp)

<details>
<summary>विस्तार देखें: वेब बोर्ड का स्टार-मैप दृश्य (कई बातचीतों का लाइव ओवरव्यू)</summary>

आपके कंप्यूटर पर पिछले 24 घंटों की हर Claude Code बातचीत एक गैलेक्सी की तरह दिखती है और सक्रिय एजेंट उसके चारों ओर घूमते हैं, जिससे सभी सेशन की स्थिति और खपत एक नज़र में दिख जाती है।

![वेब बोर्ड का स्टार मैप: हर बातचीत एक गैलेक्सी, नीचे बातचीतों की सूची, खपत और लागत](docs/images/board-universe.webp)

</details>

## यह कैसे काम करता है

हर अनुरोध को एक तय पाइपलाइन में बाँधने के बजाय Claude Code काम को चरणों में तोड़ता है और हर मोड़ पर सबसे सही मॉड्यूल चुनता है (**चर्चा**, **निष्पादन**, और **रिव्यू** किसी भी क्रम में जुड़ और दोहराए जा सकते हैं — जैसे "चर्चा → निष्पादन → रिव्यू → रिव्यू में मिली डिज़ाइन समस्या पर फिर चर्चा → सुधार"):

> संकेत: बैंगनी = Claude Code (योजना / निर्णय / जाँच) | हरा = बाहरी एजेंट | पीला = प्रवाह नियंत्रण और पॉज़ पॉइंट

```mermaid
flowchart TD
    User(["आप: हमेशा की तरह ज़रूरत बताएँ<br/>कोई नया कमांड नहीं सीखना"]) --> CC["Claude Code (फ़ोरमैन · मुख्य नियंत्रक)<br/>काम को चरणों में बाँटे और स्तर तय करे (0–3)"]

    CC -->|"स्तर 0 · ख़ुद करें"| Self["Claude Code ख़ुद निपटाए<br/>कोई बाहरी मॉडल नहीं"]
    CC -->|"स्तर 1–3 · योजना"| D1
    CC -->|"स्तर 1–3 · कोडिंग"| R1
    CC -->|"स्तर 1–3 · जोखिम जाँच"| V1

    subgraph Discuss ["① चर्चा Discuss · केवल पढ़ना"]
        D1["कई मॉडल अलग-अलग प्रस्ताव दें<br/>स्तर 2–3: भूमिकाएँ और क्रॉस-आलोचना"] --> D2["Claude Code सबूत पर फ़ैसला ले<br/>निर्णय रिकॉर्ड लिखे"]
    end

    subgraph Run ["② निष्पादन Run · नियंत्रित लेखन"]
        R1["कॉन्फ़िग और ख़ूबी के अनुसार सौंपे<br/>समानांतर विभाजन व इमेज सपोर्ट"] --> R2["Claude Code diff पढ़े व टेस्ट चलाए<br/>कमी होने पर वापस भेजे"]
        R2 -.->|"दोबारा काम"| R1
    end

    subgraph Review ["③ रिव्यू Review · नया केवल-पढ़ने का सेशन"]
        V1["बाहरी मॉडल नए सेशन में रिव्यू करें<br/>उच्च जोखिम में गैप-सीट जुड़ती है"] --> V2["Claude Code कोड से हर बिंदु जाँचे<br/>ग़लत अलर्ट हटाए और सुधार करे"]
    end

    Self --> Gate
    D2 --> Gate
    R2 --> Gate
    V2 --> Gate

    Gate{"क्या अगला चरण बाक़ी है?<br/>(तय बिंदुओं पर पॉज़ कर पूछ सकता है)"}
    Gate -->|"अगले चरण पर जाएँ<br/>(कोई भी क्रम)"| CC
    Gate -->|"सब पूरा"| Done(["सारांश रिपोर्ट<br/>किसने क्या किया · जाँच · टोकन व लागत"])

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

### स्तर 0–3 की त्वरित तालिका

स्तर केवल बदली गई लाइनों की संख्या से नहीं, बल्कि **निर्णय की जटिलता और जोखिम** से तय होता है (सूची देखकर 20 फ़ाइलों में नाम बदलना स्तर 1 है, जबकि मॉड्यूल के बीच इंटरफ़ेस बदलना या अज्ञात बग खोजना स्तर 3):

| स्तर | चर्चा Discuss (अनिश्चितता व ग़लत फ़ैसले की लागत) | निष्पादन Run (निर्णय और डिज़ाइन जटिलता) | रिव्यू Review (बदलाव का जोखिम) |
|---|---|---|---|
| **स्तर 0** | रास्ता साफ़ है या फ़ैसला हो चुका है → ख़ुद करें | एक जगह छोटा बदलाव, समझाना ज़्यादा भारी → ख़ुद करें | डॉक्स, स्टाइल, छोटे या टेस्टेड कम-जोखिम बदलाव → केवल जाँच |
| **स्तर 1** `simple` | दूसरी राय के लिए एक बार का सवाल | तरीक़ा तय है, लगभग कोई निर्णय नहीं | बड़ा पर यांत्रिक बदलाव |
| **स्तर 2** `normal` | कई विकल्पों की तुलना, सीमित प्रभाव | स्पेसिफ़िकेशन तय, स्थानीय विवरण डिज़ाइन करने हैं | बड़े सामान्य फ़ीचर और बग फ़िक्स |
| **स्तर 3** `complex` | जटिल, अनिश्चित और ग़लती महँगी | मूल कारण अज्ञात, क्रॉस-मॉड्यूल या बड़ा असर | पैसे, डेटा, कॉन्करेंसी, ऑथ या सुरक्षा से जुड़ा कोड |

> हर स्तर पर कौन-सा एजेंट चले, कितनी सीटें हों, किसकी भागीदारी अनिवार्य हो और कौन-से स्तर Claude Code ख़ुद करे — यह सब आपके कॉन्फ़िग में तय होता है।

<details>
<summary>विस्तार देखें: तीनों मॉड्यूल का विस्तृत प्रवाह (रोल मोड और इमेज पाइपलाइन सहित)</summary>

#### ① चर्चा (Discuss)

```mermaid
flowchart TD
    D0{"अनिश्चितता और ग़लत फ़ैसले की<br/>लागत के अनुसार स्तर तय करें"}
    D0 -->|"स्तर 0"| DSelf["Claude Code सीधे तय करे"]
    D0 -->|"स्तर 1 · simple"| D1["1 मॉडल से दूसरी राय लें"]
    D0 -->|"स्तर 2–3 · normal / complex"| DMode{"चर्चा मोड चुनें"}
    DMode -->|"सामान्य मोड"| DNorm["समान विषय पर समानांतर<br/>स्वतंत्र प्रस्ताव"]
    DMode -->|"रोल मोड"| DRole["विषय से भूमिकाएँ निकालें<br/>क्षमता के अनुसार सीट बाँटें"] --> DCard["हर मॉडल अपनी भूमिका के<br/>नज़रिए से प्रस्ताव दे"]
    D1 --> DDecide
    DNorm --> DCross["गंभीर मतभेद होने पर<br/>दौर 2 में क्रॉस-आलोचना"]
    DCard --> DCross
    DCross --> DDecide["Claude Code सबूत जाँचकर फ़ैसला करे<br/>(बहु-मॉडल चर्चा में निर्णय रिकॉर्ड)"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class D0,DSelf,DMode,DRole,DDecide claude
    class D1,DNorm,DCard,DCross agent
```

#### ② निष्पादन (Run: कोडिंग और इमेज पाइपलाइन)

```mermaid
flowchart TD
    R0{"काम का प्रकार तय करें"}
    R0 -->|"योजना / जाँच / निर्णय"| RHost["Claude Code ख़ुद करे"]
    R0 -->|"कोड / स्क्रिप्ट / UI / टेक्स्ट"| RLevel
    R0 -->|"इलस्ट्रेशन / स्प्राइट / वेक्टर"| IRoute

    subgraph CodeFlow ["कोड और सामान्य निष्पादन"]
        RLevel{"निर्णय और ग़लती की<br/>लागत से स्तर तय करें"}
        RLevel -->|"स्तर 0"| RZero["Claude Code सीधे बदलाव करे"]
        RLevel -->|"स्तर 1–3"| RPick{"कॉन्फ़िग और मॉडल नोट्स से चुनें"}
        RPick -->|"Claude Code चुना गया"| RZero
        RPick -->|"बाहरी एजेंट"| RRun["बाहरी एजेंट को सौंपें<br/>बड़ा काम समानांतर बाँटें"]
        RRun --> RCheck["Claude Code diff पढ़े<br/>और वास्तविक टेस्ट चलाए"]
        RCheck -.->|"सही नहीं: 1 बार रीवर्क<br/>फिर Claude ख़ुद सँभाले"| RRun
    end

    subgraph ImgFlow ["इमेज पाइपलाइन (बिना स्तर)"]
        IRoute["पॉप-अप में रास्ता चुनें<br/>बिटमैप / हाइब्रिड / वेक्टर / कोड"] --> IGen["इमेज मॉड्यूल बनाए या ड्रॉ करे<br/>(अंतिम छवि की मंज़ूरी के बाद कटिंग)"]
        IGen --> IAsset["assets बैकग्राउंड हटाए, हिस्से काटे<br/>मैनिफ़ेस्ट और कॉन्टैक्ट शीट बनाए"]
        IAsset --> ICheck["Claude Code शीट व स्क्रीनशॉट जाँचे<br/>एनीमेशन पूरा चलाकर परखे"]
        ICheck -.->|"सही नहीं: बदलकर फिर बनाए<br/>3 बार सुधार न हो तो आप तय करें"| IGen
    end

    style CodeFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style ImgFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class R0,RHost,RLevel,RZero,RPick,RCheck,IRoute,IAsset,ICheck claude
    class RRun,IGen agent
```

#### ③ रिव्यू (Review)

```mermaid
flowchart LR
    V0{"बदलाव के जोखिम से स्तर तय करें"}
    V0 -->|"स्तर 0 (कम जोखिम)"| VSelf["Claude Code की जाँच काफ़ी है<br/>बाहरी रिव्यू नहीं"]
    V0 -->|"स्तर 1–3"| VNew["अन्य मॉडल नए सेशन में रिव्यू करें<br/>जटिल स्तर पर गैप-सीट जुड़ती है"]
    VNew --> VFix["Claude Code सोर्स कोड से जाँचे<br/>ग़लत अलर्ट हटाए · सुधार व पुनः टेस्ट"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class V0,VSelf,VFix claude
    class VNew agent
```

</details>

पूरी शेड्यूलिंग प्रणाली, रोल मोड और सीन रूटिंग के लिए [यूज़र गाइड · How it works](docs/guide.md#how-it-works) (अंग्रेज़ी में) देखें।

## समर्थित एजेंट

| एजेंट | चर्चा और रिव्यू | असली काम (कोडिंग) | टिप्पणी |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ केवल पढ़ना | ✅ सैंडबॉक्स सहित | **सुझाया गया**; हर प्रकार का काम कर सकता है और इमेज बनाने वाला एकमात्र एजेंट |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ केवल पढ़ना | ✅ `edit` / `shell` | कई कंपनियों के मॉडलों तक पहुँच (OpenCode Go सहित) |
| [pi](https://github.com/earendil-works/pi) | ✅ केवल पढ़ना | ✅ `edit` / `shell` | कई कंपनियों के मॉडलों तक पहुँच, प्रोजेक्ट-स्तरीय फ़ाइल गार्ड के साथ |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ केवल पढ़ना | ✅ `edit` / `shell` | केवल foreman के रन में लोड होने वाले हुक गार्ड द्वारा नियंत्रित; agy 1.5.30+ ज़रूरी; Windows 11 पर जाँचा गया |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ केवल पढ़ना | ✅ `edit` / `shell` | इंजेक्टेड गार्ड हुक के साथ; Windows 11 और Git for Windows पर जाँचा गया |
| OpenAI-संगत API | ✅ | — | DeepSeek, Kimi, GLM, Qwen, MiMo आदि (Claude Code ज़रूरी फ़ाइलें साथ भेजता है) |

> एक ही प्रकार के एजेंट के लिए कई मॉडल कॉन्फ़िगर किए जा सकते हैं; कोई भी एजेंट सेट न होने पर भी प्लगइन काम करता है और सारा काम Claude Code ख़ुद करता है।

## जल्दी शुरू करें

**ज़रूरतें:** [Claude Code](https://claude.com/claude-code), Node.js 18+, Git 2.25+, और ऊपर दिए एजेंटों में से कोई भी, इंस्टॉल और लॉग-इन किया हुआ।

### 1. प्लगइन इंस्टॉल करें

संस्करण 1.4 से केवल एक ही प्लगइन `foreman` है, जिसमें अंग्रेज़ी और सरलीकृत चीनी दोनों शामिल हैं (भाषा सेटअप के समय चुनी जाती है)। पहले `foreman-en` इस्तेमाल करते थे? [Upgrading to 1.4](docs/guide.md#upgrading-to-14) देखें।

- **Claude डेस्कटॉप ऐप (सुझाया गया):** [नवीनतम रिलीज़](https://github.com/DaydayupV/claude-foreman/releases/latest) से `foreman.plugin` डाउनलोड करें और प्लगइन के रूप में अपलोड करें (हर हैंडऑफ़ के बाद लाइव व्यू अपने-आप टर्मिनल पैनल में खुल जाता है)।
- **मार्केटप्लेस / Claude Code CLI:**

  ```text
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

### 2. सेटअप विज़ार्ड चलाएँ

Claude Code के अंदर चलाएँ:

```text
/foreman:setup
```

यह पहले आपकी पसंदीदा भाषा पूछता है, फिर आपकी मशीन पर मौजूद टूल्स, मॉडल और रीज़निंग स्तरों को स्कैन करके कॉन्फ़िग व मॉडल नोट्स तैयार करता है और उन सभी फ़ाइलों की सूची दिखाता है जिन्हें आप ख़ुद बदल सकते हैं।

### 3. हमेशा की तरह काम करें

Claude Code से अपनी ज़रूरत सामान्य भाषा में कहें, जैसे:

> "ऑर्डर एक्सपोर्ट में तारीख़ का फ़िल्टर जोड़ो और उसके टेस्ट भी लिखो।"

हर चरण पर वह ख़ुद तय करता है कि चर्चा करनी है, काम सौंपना है या रिव्यू करवाना है, और अंत में बताता है कि किसने क्या किया, जाँच कैसे हुई और कितनी लागत लगी।

किसी चरण को सीधे बुलाने के लिए आप `/foreman:discuss`, `/foreman:run`, `/foreman:review`, `/foreman:watch`, `/foreman:status`, और `/foreman:config` का उपयोग भी कर सकते हैं।

## दस्तावेज़ और संसाधन

- [संपूर्ण यूज़र गाइड](docs/guide.md) (अंग्रेज़ी में; [简体中文](docs/guide.zh-Hans.md)): एजेंट, कॉन्फ़िगरेशन, पॉज़ पॉइंट, रोल-मोड चर्चा, सीन रूटिंग, मॉडल नोट्स, इमेज पाइपलाइन, वेब बोर्ड, सुरक्षा और अपग्रेड
- [रिलीज़ नोट्स](https://github.com/DaydayupV/claude-foreman/releases)
- [परिचय वीडियो](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## योगदान

Issues और pull requests का स्वागत है।

Skill निर्देश अंग्रेज़ी और सरलीकृत चीनी दोनों में `foreman/locales/` के भीतर रखे जाते हैं: बदलाव करते समय दोनों भाषाओं को एक ही pull request में अपडेट करें, और भेजने से पहले ये जाँच चलाएँ:

```bash
npm test
node tools/check-package.mjs
```

अधिक जानकारी के लिए यूज़र गाइड का [Development](docs/guide.md#development) अनुभाग और [tests/README.md](tests/README.md) देखें।

## लाइसेंस

[MIT](LICENSE)
