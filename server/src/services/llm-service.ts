import type { Core } from '@strapi/strapi';
import { OpenAI, AzureOpenAI } from 'openai';

import {
  LLMServiceType,
  PluginUserConfig,
  TranslatableField,
  TranslationConfig,
  TranslationResponse,
  UIDField,
} from '../../src/types';
import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  DEFAULT_SYSTEM_PROMPT,
  SYSTEM_PROMPT_APPENDIX,
  SYSTEM_PROMPT_FIX,
  USER_PROMPT_FIX_PREFIX,
} from '../config/constants';
import {
  balanceJSONBraces,
  cleanJSONString,
  extractJSONObject,
  safeJSONParse,
} from '../utils/json-utils';

const llmClient = process.env.STRAPI_ADMIN_LLM_TRANSLATOR_AZURE_API_VERSION
  ? new AzureOpenAI({
      baseURL: process.env.STRAPI_ADMIN_LLM_TRANSLATOR_LLM_BASE_URL ?? DEFAULT_LLM_BASE_URL,
      apiKey: process.env.LLM_TRANSLATOR_LLM_API_KEY ?? 'not_set',
      apiVersion: process.env.STRAPI_ADMIN_LLM_TRANSLATOR_AZURE_API_VERSION,
    })
  : new OpenAI({
      baseURL: process.env.STRAPI_ADMIN_LLM_TRANSLATOR_LLM_BASE_URL ?? DEFAULT_LLM_BASE_URL,
      apiKey: process.env.LLM_TRANSLATOR_LLM_API_KEY ?? 'not_set',
    });

const LLM_MODEL = process.env.STRAPI_ADMIN_LLM_TRANSLATOR_LLM_MODEL ?? DEFAULT_LLM_MODEL;

const BATCH_SIZE = 10; // TODO
const MAX_TRANSLATION_ATTEMPTS = 2;

// helper to merge batches safely
const deepMerge = (target: any, source: any): any => {
  const output = { ...target };
  for (const key in source) {
    const sourceValue = source[key];
    const targetValue = target[key];

    if (
      sourceValue instanceof Object &&
      !Array.isArray(sourceValue) &&
      targetValue instanceof Object &&
      !Array.isArray(targetValue)
    ) {
      output[key] = deepMerge(targetValue, sourceValue);
    } else {
      output[key] = sourceValue;
    }
  }
  return output;
};

const hasTranslatedString = (source: any, translated: any): boolean => {
  if (typeof source === 'string') {
    return typeof translated === 'string' && source !== translated;
  }

  if (Array.isArray(source)) {
    return source.some((value, index) => hasTranslatedString(value, translated?.[index]));
  }

  if (source && typeof source === 'object') {
    return Object.entries(source).some(([key, value]) =>
      hasTranslatedString(value, translated?.[key])
    );
  }

  return false;
};

const getValueAtPath = (data: Record<string, any>, path: string[]): any => {
  let value = data;
  for (const part of path) {
    value = value?.[part];
    if (value === undefined) break;
  }
  return value;
};

const isFieldTranslated = (
  field: TranslatableField,
  translatedData: Record<string, any>
): boolean => {
  if (typeof field.value === 'string' && field.value.trim() === '') {
    return true;
  }

  return hasTranslatedString(field.value, getValueAtPath(translatedData, field.path));
};

const getLanguageName = (targetLanguage: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(targetLanguage) ?? targetLanguage;
  } catch (error) {
    if (error instanceof RangeError) {
      return targetLanguage;
    }

    throw error;
  }
};

const extractTranslatableFields = (
  contentType: Record<string, any>,
  fields: Record<string, any>,
  components: Record<string, any> = {}
): TranslatableField[] => {
  const translatableFields: TranslatableField[] = [];

  const isTranslatableFieldSchema = (
    schema: Record<string, any> | undefined,
    value: any
  ): boolean => {
    if (!schema) {
      return false;
    }

    const { type } = schema;

    const isStringType = ['string', 'text'].includes(type) && typeof value === 'string';

    const isRichTextType =
      ['richtext', 'richText', 'blocks'].includes(type) &&
      (typeof value === 'string' || typeof value === 'object');

    const isJSONType = type === 'json' && typeof value === 'object';
    const isNotUID = type !== 'uid';
    const isLocalizable = schema.pluginOptions?.i18n?.localized !== false;

    return (isStringType || isRichTextType || isJSONType) && isNotUID && isLocalizable;
  };

  const traverse = (
    schema: Record<string, any>,
    data: Record<string, any>,
    path: string[] = [],
    originalPath: string[] = []
  ) => {
    Object.entries(schema.attributes || {}).forEach(([fieldName, fieldSchemaRaw]) => {
      const fieldSchema = fieldSchemaRaw as Record<string, any>;
      const value = data?.[fieldName];
      if (value === undefined || value === null) {
        return;
      }

      if (isTranslatableFieldSchema(fieldSchema, value)) {
        translatableFields.push({
          path: [...path, fieldName],
          value,
          originalPath: [...originalPath, fieldName],
        });
        return;
      }

      if (fieldSchema.type === 'component') {
        const componentSchema = components[fieldSchema.component];
        if (!componentSchema) return;

        if (fieldSchema.repeatable && Array.isArray(value)) {
          value.forEach((item: any, index: number) =>
            traverse(
              componentSchema,
              item,
              [...path, fieldName, String(index)],
              [...originalPath, fieldName, String(index)]
            )
          );
        } else if (typeof value === 'object') {
          traverse(componentSchema, value, [...path, fieldName], [...originalPath, fieldName]);
        }
      } else if (fieldSchema.type === 'dynamiczone' && Array.isArray(value)) {
        value.forEach((item: any, index: number) => {
          const compSchema = components[item.__component];
          if (compSchema) {
            traverse(
              compSchema,
              item,
              [...path, fieldName, String(index)],
              [...originalPath, fieldName, String(index)]
            );
          }
        });
      }
    });
  };

  traverse(contentType, fields, [], []);

  return translatableFields;
};

const prepareTranslationPayload = (fields: TranslatableField[]): Record<string, any> => {
  const payload: Record<string, any> = {};

  fields.forEach((field) => {
    let current = payload;
    field.path.forEach((part, index) => {
      if (index === field.path.length - 1) {
        current[part] = field.value;
      } else {
        current[part] = current[part] || {};
        current = current[part];
      }
    });
  });

  return payload;
};

const mergeTranslatedContent = (
  originalData: Record<string, any>,
  translatedData: Record<string, any>,
  translatableFields: TranslatableField[]
): Record<string, any> => {
  const result = JSON.parse(JSON.stringify(originalData));

  translatableFields.forEach((field) => {
    let translatedValue = translatedData;
    for (const part of field.path) {
      translatedValue = translatedValue?.[part];
      if (translatedValue === undefined) break;
    }

    if (translatedValue !== undefined) {
      let current = result;
      field.originalPath.forEach((part, index) => {
        if (index === field.originalPath.length - 1) {
          current[part] = translatedValue;
        } else {
          current = current[part];
        }
      });
    }
  });

  return result;
};

const generateSlug = async (
  data: Record<string, any>,
  field: string,
  contentTypeUID: string
): Promise<string> => {
  // Get the UID service
  const uidService = strapi.service('plugin::content-manager.uid');

  // Generate a unique UID based on the title field
  const slug = await uidService.generateUIDField({
    contentTypeUID,
    field,
    data,
  });

  return slug;
};

const findUIDFields = (contentType: Record<string, any>): UIDField[] => {
  const uidFields: UIDField[] = [];

  Object.entries(contentType.attributes || {}).forEach(([fieldName, schema]: [string, any]) => {
    if (schema.type === 'uid' && schema.targetField) {
      uidFields.push({
        fieldName,
        targetField: schema.targetField,
      });
    }
  });

  return uidFields;
};

const generateUIDsForTranslatedFields = async (
  uidFields: UIDField[],
  translatedData: Record<string, any>,
  contentTypeUID: string,
  mergedContent: Record<string, any>
): Promise<Record<string, any>> => {
  const translatedUIDs: Record<string, any> = {};

  for (const { fieldName, targetField } of uidFields) {
    // Only generate new UID if the target field was translated
    if (translatedData[targetField] !== undefined) {
      try {
        const newUID = await generateSlug(
          {
            ...mergedContent,
            [targetField]: translatedData[targetField],
          },
          fieldName,
          contentTypeUID
        );
        translatedUIDs[fieldName] = newUID;
      } catch (error) {
        console.error(`Failed to generate UID for field ${fieldName}:`, error);
      }
    }
  }

  return translatedUIDs;
};

const llmService = ({ strapi }: { strapi: Core.Strapi }): LLMServiceType => ({
  async generateWithLLM(
    contentType: Record<string, any>,
    fields: Record<string, any>,
    components: Record<string, any>,
    config: TranslationConfig
  ): Promise<TranslationResponse> {
    try {
      const userConfig = await getUserConfig();

      const translatableFields = extractTranslatableFields(contentType, fields, components);

      // Split translatableFields in batches
      const batches: TranslatableField[][] = [];
      for (let i = 0; i < translatableFields.length; i += BATCH_SIZE) {
        batches.push(translatableFields.slice(i, i + BATCH_SIZE));
      }

      const systemPrompt = await buildSystemPrompt(userConfig);

      // Process all batches parallel
      const translatedResults = await Promise.all(
        batches.map(async (batch) => {
          let pendingFields = batch;
          let translatedData: Record<string, any> = {};

          for (
            let attempt = 0;
            attempt < MAX_TRANSLATION_ATTEMPTS && pendingFields.length > 0;
            attempt += 1
          ) {
            const translationPayload = prepareTranslationPayload(pendingFields);
            const prompt = buildPrompt(translationPayload, config.targetLanguage, attempt > 0);
            const response = await callLLMProvider(prompt, systemPrompt, translationPayload);
            translatedData = deepMerge(translatedData, await parseLLMResponse(response));
            pendingFields = pendingFields.filter(
              (field) => !isFieldTranslated(field, translatedData)
            );
          }

          if (pendingFields.length > 0) {
            throw new Error(
              `The translation provider did not translate every requested field after ${MAX_TRANSLATION_ATTEMPTS} attempts.`
            );
          }

          return translatedData;
        })
      );

      // Merge translated batch results into one object
      const translatedData = translatedResults.reduce((acc, curr) => {
        return deepMerge(acc, curr);
      }, {});

      const hasAnyTranslatedText = translatableFields.some((field) => {
        let translatedValue = translatedData;
        for (const part of field.path) {
          translatedValue = translatedValue?.[part];
          if (translatedValue === undefined) break;
        }

        return hasTranslatedString(field.value, translatedValue);
      });

      if (translatableFields.length > 0 && !hasAnyTranslatedText) {
        throw new Error(
          'The translation provider returned the original text without translating it.'
        );
      }

      // Merge original content payload with translation
      const mergedContent = mergeTranslatedContent(fields, translatedData, translatableFields);

      // Handle UID fields as they might have a relation base to another translated field
      const uidFields = findUIDFields(contentType);
      const translatedUIDs = await generateUIDsForTranslatedFields(
        uidFields,
        translatedData,
        contentType.uid,
        mergedContent
      );

      return {
        data: {
          ...mergedContent,
          ...translatedUIDs,
        },
        meta: {
          ok: true,
          status: 200,
          message: 'Translation completed successfully',
        },
      };
    } catch (error) {
      strapi.log.error('LLM translation error:', error);
      return {
        data: fields, // Return original fields in case of error
        meta: {
          ok: false,
          status: 500,
          message: error instanceof Error ? error.message : 'Translation failed',
        },
      };
    }
  },
});

const buildPrompt = (
  fields: Record<string, any>,
  targetLanguage: string,
  isRetry = false
): string => {
  const languageName = getLanguageName(targetLanguage);

  return `You are translating content from a CMS. Translate every translatable text value in the following JSON data into ${languageName} (locale: ${targetLanguage}).

IMPORTANT RULES:
1. Preserve all JSON structure and keys exactly as provided
2. Translate every non-empty string value, including titles and nested component fields; do not leave translatable values unchanged
3. Maintain any markdown formatting within the text
4. Keep HTML tags intact if present
5. Preserve any special characters or placeholders
6. Return ONLY the translated JSON object
7. Ensure the JSON is valid and well-formed. Keep arrays and nested objects intact
8. Do not add any explanations or comments
9. Ensure professional and culturally appropriate translations
${isRetry ? '10. This is a retry for an incomplete translation; ensure every non-empty string value is translated.' : ''}

SOURCE JSON:
${JSON.stringify(fields, null, 2)}`;
};

const getUserConfig = async (): Promise<PluginUserConfig> => {
  // Get configuration from plugin store
  const pluginStore = strapi.store({
    environment: strapi.config.environment,
    type: 'plugin',
    name: 'strapi-llm-translator-json-schema',
  });

  const config = (await pluginStore.get({ key: 'configuration' })) as PluginUserConfig;

  return config;
};

const buildSystemPrompt = async (userConfig: PluginUserConfig): Promise<string> => {
  return `${userConfig?.systemPrompt || DEFAULT_SYSTEM_PROMPT} ${SYSTEM_PROMPT_APPENDIX}`;
};

const buildJSONSchema = (value: unknown): Record<string, unknown> => {
  if (Array.isArray(value)) {
    const itemSchemas = Array.from(
      new Map(
        value.map((item) => {
          const schema = buildJSONSchema(item);
          return [JSON.stringify(schema), schema];
        })
      ).values()
    );

    return {
      type: 'array',
      items:
        itemSchemas.length === 0
          ? { type: 'string' }
          : itemSchemas.length === 1
            ? itemSchemas[0]
            : { anyOf: itemSchemas },
    };
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    return {
      type: 'object',
      properties: Object.fromEntries(entries.map(([key, item]) => [key, buildJSONSchema(item)])),
      required: entries.map(([key]) => key),
      additionalProperties: false,
    };
  }

  return { type: value === null ? 'null' : typeof value };
};

const createLLMRequest = (
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  schema?: Record<string, unknown>
) => {
  const request = {
    model: LLM_MODEL,
    messages,
  };

  if (!schema) {
    return llmClient.chat.completions.create(request);
  }

  return llmClient.chat.completions.create({
    ...request,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'translation',
        strict: true,
        schema,
      },
    },
  });
};

const callLLMProvider = async (
  prompt: string,
  systemPrompt: string,
  translationPayload: Record<string, any>
): Promise<any> => {
  return createLLMRequest(
    [
      {
        role: 'system',
        content: systemPrompt,
      },
      {
        role: 'user',
        content: prompt,
      },
    ],
    buildJSONSchema(translationPayload)
  );
};

const requestJSONCorrection = async (invalidJson: string): Promise<Record<string, any>> => {
  const response = await createLLMRequest([
    {
      role: 'system',
      content: SYSTEM_PROMPT_FIX,
    },
    {
      role: 'user',
      content: `${USER_PROMPT_FIX_PREFIX} ${invalidJson}`,
    },
  ]);

  const correctedContent = response.choices[0]?.message?.content;
  if (!correctedContent) throw new Error('No content in correction response');

  return safeJSONParse(correctedContent.trim());
};

const parseLLMResponse = async (response: any): Promise<Record<string, any>> => {
  try {
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error('No content in response');

    const cleanContent = cleanJSONString(content);
    const jsonContent = extractJSONObject(cleanContent);

    try {
      return safeJSONParse(jsonContent);
    } catch (parseError) {
      const balancedContent = balanceJSONBraces(jsonContent);

      try {
        return safeJSONParse(balancedContent);
      } catch (secondError) {
        console.error('Second parse attempt failed:', secondError);
        return await requestJSONCorrection(cleanContent);
      }
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    throw new Error(`Translation failed: ${errorMessage}`);
  }
};

export default llmService;
