# <img alt="Strapi LLM Translator Icon" src="./docs/strapi-llm-translator-icon.png" width="50"> Strapi LLM Translator

#### AI-Powered Content Translation for Strapi

## About This Fork

The original plugin's `json_object` response format was not accepted by Anthropic's OpenAI-compatible endpoint. This fork switches to `json_schema` and includes a few related changes:

- Builds a strict JSON Schema from the content being translated to preserve its structure and keys.
- Omits the `temperature` parameter, which Anthropic's endpoint does not support.
- Converts the target locale code into a language name for the translation prompt.
- Retries when the response leaves translatable fields untranslated (up to two attempts total) and reports an error if any remain untranslated.

Anthropic is supported through its OpenAI-compatible API endpoint; this fork does not call Anthropic's native Messages API directly.

The rest of this README is based on the original plugin's documentation, with fork-specific details updated where noted.

The Strapi LLM Translator plugin enhances your localization workflow by utilising LLMs to translate your content fields with a single click. Compatible with any OpenAI-compatible LLM, it preserves your original formatting while delivering fast, accurate results in seconds.

## 🚀 Key Features

- 🌍 **Multi-field Support** - Translates all text-based fields (string, text, richtext) and JSON/Blocks content, including Strapi 5 structured rich text
- 🔌 **LLM Agnostic** - Works with any OpenAI-compatible API (your choice of provider or local)
- 📝 **Format Preservation** - Maintains markdown formatting during translation
- 🔗 **Smart UUID Handling** - Auto-translates slugs when i18n is enabled with relative fields
- ⚡ **Auto-fill** - Instantly populates generated translations

---

<img alt="strapi-llm-translator" style="border-radius:5px" src="./docs/strapi-llm-translator.gif" width="640">

---

## ✅ Tested With

- **Strapi**: v5.46.0
- **LLM Providers**:
  - Anthropic (OpenAI-compatible endpoint): `claude-haiku-5-5`

## 🛠️ Installation & Setup

### Prerequisites

- Strapi project (v5+)
- API key for your preferred LLM provider, Base Url + Model Name (+ API Version for Azure OpenAI)
- Configured internationalization with at least two languages in your Strapi application

### Installation

1. Install the plugin in your Strapi project:

```bash
npm install strapi-llm-translator-json-schema
```

2. Configure environment variables:

```
# Optional - Your LLM provider API key (Can be left empty if there is no API Key needed)
LLM_TRANSLATOR_LLM_API_KEY=

# Optional - Defaults to OpenAI's endpoint
STRAPI_ADMIN_LLM_TRANSLATOR_LLM_BASE_URL=

# Optional - ⚠️ Only Required for Azure OpenAI
STRAPI_ADMIN_LLM_TRANSLATOR_AZURE_API_VERSION=

# Optional - Defaults to gpt-4o
STRAPI_ADMIN_LLM_TRANSLATOR_LLM_MODEL=
```

3. Rebuild your admin panel:

```
npm run build
```

After installation, customize the translation behavior through the LLM Translator configuration page:

---

<img alt="Strapi LLM Translator Configuration screen" style="border-radius:5px" src="./docs/strapi-llm-translator-configuration.png" width="640">

---

## 💻 Plugin Development

To contribute to the plugin development:

1. Navigate to your Strapi project
2. Add and link the plugin: `npx yalc add strapi-llm-translator-json-schema && npx yalc link strapi-llm-translator-json-schema && npm install`
3. Start your Strapi project
4. In a separate terminal, watch the plugin for changes:
   `npm run watch:link`

## Contributors ✨

Thanks goes to these wonderful people:

- [jacco-webleads](https://github.com/jacco-webleads) (Parallel Batch Processing)
- [asiegrist](https://github.com/asiegrist) (Azure OpenAI Support)
- [DrTimmi](https://github.com/DrTimmi) (Support for nested components, dynamic zones, rich-text fields, and robust JSON parsing)

## Fork Maintainer

- [JJonka](https://github.com/JJonka) (JSON Schema response support and related Anthropic compatibility, locale-name resolution, and retries for incomplete translations)

## Original Author

- [grenzbotin](https://github.com/grenzbotin) – [vulpis.dev](https://vulpis.dev)

Distributed under the MIT license.
See `LICENSE` for more information.
