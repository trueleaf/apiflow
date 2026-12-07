import { useHttpNode } from '@/store/httpNode/httpNodeStore';
import { ref, toRaw } from 'vue';
import json5 from 'json5'
import { HttpNode, ApidocProperty, ApidocVariable } from '@src/types';
import { getFormDataFromFormDataParams, getObjectPathParams, getStringFromParams, safeDecodeURIComponent, getObjectVariable } from '@/helper'
import { getCompiledTemplate } from '@/helper';
import { useVariable } from '@/store/projectWorkbench/variablesStore';
import { HttpRequestOptions, JsonData, RedirectOptions, ResponseInfo } from '@src/types/index.ts';
import { computeCommonHeaderEffect, useCommonHeader } from '@/store/projectWorkbench/commonHeaderStore';
import { useProjectWorkbench } from '@/store/projectWorkbench/projectWorkbenchStore';
import { useProjectNav } from '@/store/projectWorkbench/projectNavStore';
import { useHttpNodeResponse } from '@/store/httpNode/httpNodeResponseStore';
import { useHttpNodeConfig } from '@/store/httpNode/httpNodeConfigStore';
import { httpNodeCache } from '@/cache/httpNode/httpNodeCache';
import { httpResponseCache } from '@/cache/httpNode/httpResponseCache';
import { commonHeaderCache } from '@/cache/project/commonHeadersCache';
import { sendHistoryCache } from '@/cache/sendHistory/sendHistoryCache';
import { config } from '@src/config/config';
import { nanoid } from 'nanoid/non-secure';
import { cloneDeep } from "lodash-es";
import { useHttpNodeRequest } from '@/store/httpNode/httpNodeRequestStore';
import { i18n } from '@/i18n';
import { useCookies } from '@/store/projectWorkbench/cookiesStore';
import { InitDataMessage, OnEvalSuccess, ReceivedEvent } from '@/worker/httpNodePreRequest/types/types.ts';
import type { Method } from '@src/types/request';
import { parse } from 'set-cookie-parser';
import preRequestWorker from '@/worker/httpNodePreRequest/httpNodePreRequest.ts?worker&inline';
import { WebSocketNode } from '@src/types/websocketNode';
import { useRuntime } from '@/store/runtime/runtimeStore';
import { isDesktop } from '@/helper';
import { trackEvent } from '@/utils/analytics';
import { webRequest } from './request.web';
import { executeHttpAfterScript } from './executeAfterScript';
import { useEnvironment } from '@/store/projectWorkbench/environmentStore';
/*
|--------------------------------------------------------------------------
| 发送请求
|--------------------------------------------------------------------------
*/
const resolveTemporaryVariableTypeAndValue = (value: unknown): { type: ApidocVariable['type']; value: string } => {
  if (value === null) {
    return { type: 'null', value: 'null' }
  }
  if (typeof value === 'number') {
    return { type: 'number', value: String(value) }
  }
  if (typeof value === 'boolean') {
    return { type: 'boolean', value: value ? 'true' : 'false' }
  }
  if (typeof value === 'string') {
    return { type: 'string', value }
  }
  const serializedValue = JSON.stringify(value)
  if (serializedValue === undefined) {
    return { type: 'string', value: String(value) }
  }
  return { type: 'any', value: serializedValue }
}
const buildTemporaryApidocVariables = (temporaryVariables: Record<string, unknown>): ApidocVariable[] => {
  return Object.keys(temporaryVariables).map((name) => {
    const valueInfo = resolveTemporaryVariableTypeAndValue(temporaryVariables[name])
    return {
      _id: `pre_request_${name}`,
      projectId: '',
      name,
      type: valueInfo.type,
      value: valueInfo.value,
      fileValue: {
        name: '',
        path: '',
        fileType: '',
      },
    }
  })
}
const getMergedTemplateVariables = (temporaryVariables?: Record<string, unknown> | null, nodeId?: string): ApidocVariable[] => {
  const variableStore = useVariable();
  const environmentStore = useEnvironment();
  const environmentVariables = environmentStore.buildCurrentEnvironmentApidocVariables();
  const requestTemporaryVariables = nodeId ? variableStore.getRequestTemporaryVariables(nodeId) : {};
  const requestTemporaryApidocVariables = buildTemporaryApidocVariables(requestTemporaryVariables)
  const temporaryApidocVariables = buildTemporaryApidocVariables(temporaryVariables || {})
  return variableStore.variables.concat(environmentVariables, requestTemporaryApidocVariables, temporaryApidocVariables);
}
const normalizeHeaderKey = (key: string): string => key.trim().toLowerCase()
const findHeaderKey = <T extends string | null>(headers: Record<string, T>, key: string): string | undefined => {
  const normalizedKey = normalizeHeaderKey(key);
  return Object.keys(headers).find(headerKey => normalizeHeaderKey(headerKey) === normalizedKey);
}
const setHeaderValue = <T extends string | null>(headers: Record<string, T>, key: string, value: T): void => {
  const realKey = key.trim();
  if (!realKey) {
    return;
  }
  const existedKey = findHeaderKey(headers, realKey);
  if (existedKey && existedKey !== realKey) {
    delete headers[existedKey];
  }
  headers[realKey] = value;
}
const getHeaderValue = <T extends string | null>(headers: Record<string, T>, key: string): T | undefined => {
  const existedKey = findHeaderKey(headers, key);
  return existedKey ? headers[existedKey] : undefined;
}
const deleteHeaderValue = <T extends string | null>(headers: Record<string, T>, key: string): void => {
  const existedKey = findHeaderKey(headers, key);
  if (existedKey) {
    delete headers[existedKey];
  }
}
const shouldAutoConvertLocalhostToIp = (): boolean => {
  const httpNodeConfigStore = useHttpNodeConfig();
  return httpNodeConfigStore.currentHttpNodeConfig.autoConvertLocalhostToIp;
}
const convertStringValueAsync = (data: JsonData, temporaryVariables?: Record<string, unknown> | null, nodeId?: string) => {
  const needConvertList: Promise<void>[] = [];
  const variables = getMergedTemplateVariables(temporaryVariables, nodeId);
  const loop = (jsonData: JsonData) => {
    const isSimpleValue = (typeof jsonData === 'string' || typeof jsonData === 'number' || typeof jsonData === 'boolean' || jsonData === null);
    const isArray = Array.isArray(jsonData);
    const isObject = !isArray && !isSimpleValue;
    if (isArray) {
      for (let i = 0; i < jsonData.length; i++) {
        const item = jsonData[i];
        if (Array.isArray(item)) {
          loop(item);
        } else if (typeof item === 'object') {
          loop(item);
        } else if (typeof item === 'string') {
          needConvertList.push(new Promise(resolve => {
            getCompiledTemplate(item, variables).then((replacedValue) => {
              jsonData[i] = replacedValue;
              resolve()
            });
          }))
        }
      }
    } else if (isObject) {
      for (const key in jsonData) {
        const value = (jsonData as { [key: string]: JsonData })[key];
        if (Array.isArray(value)) {
          loop(value)
        } else if (typeof value === 'object') {
          loop(value);
        } else if (typeof value === 'string') {
          needConvertList.push(new Promise(resolve => {
            getCompiledTemplate(value, variables).then((replacedValue) => {
              jsonData[key] = replacedValue;
              resolve()
            });
          }))
        }
      }
    }
  }
  loop(data);
  return needConvertList;
}
const getMethod = (apidoc: HttpNode) => {
  return apidoc.item.method;
}
const isAbsoluteHttpUrl = (value: string) => /^https?:\/\//i.test(value.trim());
const joinUrlPath = (prefix: string, path: string): string => {
  if (!prefix) {
    return path;
  }
  if (!path) {
    return prefix;
  }
  if (prefix.endsWith('/') && path.startsWith('/')) {
    return prefix + path.slice(1);
  }
  if (!prefix.endsWith('/') && !path.startsWith('/')) {
    return `${prefix}/${path}`;
  }
  return prefix + path;
}
export const getUrl = async (httpNode: HttpNode, temporaryVariables?: Record<string, unknown> | null) => {
  if (!httpNode.item.url.path || httpNode.item.url.path.trim() === '') {
    return '';
  }
  const variables = getMergedTemplateVariables(temporaryVariables, httpNode._id);
  const environmentStore = useEnvironment();
  const objectVariable = await getObjectVariable(variables);
  const { url, queryParams, paths, } = httpNode.item;
  const queryString = await getStringFromParams(queryParams, objectVariable, { checkSelect: true, addQuestionMark: true });
  const objectPathParams = await getObjectPathParams(paths, objectVariable);
  const replacedPathParamsString = url.path.replace(/(?<!\{)\{([^{}]+)\}(?!\})/g, (_, variableName) => {
    return objectPathParams[variableName] || ''
  }); // 替换路径参数
  const pathString = String(await getCompiledTemplate(replacedPathParamsString, variables));
  const environmentBaseUrl = environmentStore.activeEnvironment?.baseUrl?.trim() || '';
  const prefixTemplate = environmentBaseUrl || url.prefix || '';
  const prefixString = prefixTemplate ? String(await getCompiledTemplate(prefixTemplate, variables)) : '';
  let fullUrl = isAbsoluteHttpUrl(pathString)
    ? pathString + queryString
    : joinUrlPath(prefixString, pathString) + queryString;
  if (!fullUrl.startsWith('http') && !fullUrl.startsWith('https')) {
    // 如果以/开头，需要去掉开头的/再添加http://，避免出现http:///
    if (fullUrl.startsWith('/')) {
      fullUrl = `http:/${fullUrl}`
    } else {
      fullUrl = `http://${fullUrl}`
    }
  }
  if (shouldAutoConvertLocalhostToIp() && fullUrl.includes('localhost')) {
    fullUrl = fullUrl.replace('localhost', '127.0.0.1')
  }
  fullUrl = await getCompiledTemplate(fullUrl, variables);
  return fullUrl;
}
export const getWebSocketUrl = async (websocketNode: WebSocketNode, temporaryVariables?: Record<string, unknown> | null) => {
  const variables = getMergedTemplateVariables(temporaryVariables, websocketNode._id);
  const objectVariable = await getObjectVariable(variables);
  const { url, queryParams } = websocketNode.item;
  const queryString = await getStringFromParams(queryParams, objectVariable, { checkSelect: true, addQuestionMark: true });
  let fullUrl = url.path + queryString;
  if (!fullUrl.startsWith('ws') && !fullUrl.startsWith('wss')) {
    // 如果以/开头，需要只添加一个/，避免出现ws:///
    if (fullUrl.startsWith('/')) {
      fullUrl = `ws:/${fullUrl}`
    } else {
      fullUrl = `ws://${fullUrl}`
    }
  }
  if (shouldAutoConvertLocalhostToIp() && fullUrl.includes('localhost')) {
    fullUrl = fullUrl.replace('localhost', '127.0.0.1')
  }
  fullUrl = await getCompiledTemplate(fullUrl, variables);
  return fullUrl;
}

/*
 * 获取WebSocket请求头
 * 1.从默认请求头中获取必需的WebSocket握手头
 * 2.从用户定义请求头中获取请求头
 * 3.从公共请求头中获取请求头 
 * 4.从cookie中读取请求头
 */
export const getWebSocketHeaders = async (websocketNode: WebSocketNode, defaultHeaders: ApidocProperty<'string'>[], fullUrl: string, temporaryVariables?: Record<string, unknown> | null) => {
  const variables = getMergedTemplateVariables(temporaryVariables, websocketNode._id);
  const commonHeaderStore = useCommonHeader();
  const projectNavStore = useProjectNav();
  const { getMachtedCookies } = useCookies();
  const projectId = websocketNode.projectId;
  const navs = projectNavStore.navs[projectId];
  const currentSelectNav = navs?.find((nav) => nav.selected) || null;

  if (!currentSelectNav) {
    console.warn('未匹配到当前选中nav');
    return {};
  }

  const defaultCommonHeaders = commonHeaderStore.getCommonHeadersById(currentSelectNav?._id || "");
  const ignoreHeaderIds = commonHeaderCache.getIgnoredCommonHeaderByTabId(projectId, currentSelectNav?._id ?? "") || [];
  const { effective: commonHeaders } = computeCommonHeaderEffect(defaultCommonHeaders, ignoreHeaderIds);
  const headers = websocketNode.item.headers;
  const headersObject: Record<string, string> = {};

  // Web 环境生成 Sec-WebSocket-Key
  const generateWebSocketKey = (): string => {
    const buffer = new Uint8Array(16);
    crypto.getRandomValues(buffer);
    let binary = "";
    for (let i = 0; i < buffer.length; i++) {
      binary += String.fromCharCode(buffer[i]);
    }
    return btoa(binary);
  };


  // 从URL中提取Host
  const getHostFromUrl = (url: string) => {
    try {
      const urlObj = new URL(url);
      return urlObj.host;
    } catch {
      return 'localhost';
    }
  };

  // 处理默认请求头
  for (let i = 0; i < defaultHeaders.length; i++) {
    const header = defaultHeaders[i];
    if (!header.select && header.key !== 'Host' && header.key !== 'Upgrade' && header.key !== 'Connection' && header.key !== 'Sec-WebSocket-Key' && header.key !== 'Sec-WebSocket-Version') {
      continue; // 跳过未选中的可选请求头
    }

    // 特殊处理必需的请求头
    if (header.key === 'Host') {
      setHeaderValue(headersObject, header.key, getHostFromUrl(fullUrl));
    } else if (header.key === 'Upgrade') {
      setHeaderValue(headersObject, header.key, header.value || 'websocket');
    } else if (header.key === 'Connection') {
      setHeaderValue(headersObject, header.key, header.value || 'Upgrade');
    } else if (header.key === 'Sec-WebSocket-Key') {
      setHeaderValue(headersObject, header.key, generateWebSocketKey());
    } else if (header.key === 'Sec-WebSocket-Version') {
      setHeaderValue(headersObject, header.key, '13');
    } else if (header.value) {
      // 处理其他默认请求头
      const realValue = await getCompiledTemplate(header.value, variables);
      setHeaderValue(headersObject, header.key, realValue);
    }
  }

  // 处理公共请求头
  for (let i = 0; i < commonHeaders.length; i++) {
    const header = commonHeaders[i];
    const realKey = await getCompiledTemplate(header.key, variables);
    if (realKey.trim() === '') {
      continue;
    }
    const headerKeyLower = realKey.trim().toLowerCase();

    // 不允许覆盖关键的WebSocket握手头
    if (headerKeyLower === 'sec-websocket-key' || headerKeyLower === 'sec-websocket-version') {
      continue;
    }

    const realValue = await getCompiledTemplate(header.value, variables);
    setHeaderValue(headersObject, realKey, realValue);
  }

  // 处理用户填写的请求头 (会覆盖公共请求头)
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    if (!header.select) {
      continue;
    }
    const realKey = await getCompiledTemplate(header.key, variables);
    if (realKey.trim() === '') {
      continue;
    }
    const headerKeyLower = realKey.trim().toLowerCase();

    // 不允许覆盖关键的WebSocket握手头
    if (headerKeyLower === 'sec-websocket-key' || headerKeyLower === 'sec-websocket-version') {
      continue;
    }

    const realValue = await getCompiledTemplate(header.value, variables);
    setHeaderValue(headersObject, realKey, realValue);
  }

  // 处理Cookie
  const matchedCookies = getMachtedCookies(fullUrl);
  if (matchedCookies.length > 0) {
    const cookieHeader = matchedCookies.map(c => `${c.name}=${c.value}`).join('; ');
    setHeaderValue(headersObject, 'Cookie', cookieHeader);
  }
  // console.log('最终WebSocket请求头', headersObject);
  return headersObject;
};
const getBody = async (apidoc: HttpNode, temporaryVariables?: Record<string, unknown> | null): Promise<HttpRequestOptions['body']> => {
  const { changeResponseInfo, changeRequestState } = useHttpNodeResponse()
  const variables = getMergedTemplateVariables(temporaryVariables, apidoc._id);
  const objectVariable = await getObjectVariable(variables)
  const { changeFormDataErrorInfoById } = useHttpNode()
  const { mode, urlencoded } = apidoc.item.requestBody;
  if (mode === 'json' && apidoc.item.requestBody.rawJson.trim()) {
    /*
     * 情况1：json值存在超长数字，在js中会被截断 例如：{ num: 123456789087654321 } 会被转换为 { num: 123456789087654320 } 
     * 情况2："{{ 变量名称 }}" 会被解析为实际变量值
     * 情况3："{{ @xxx }}" 会被保留为字符串
     * 情况4: "\{{ @xxx }}" 反斜杠转义，不会被解析
     */
    const bigNumberMap: Record<string, string> = {}; // 存储超长数字
    const MAX_SAFE_INTEGER_LENGTH = 16; // Number.MAX_SAFE_INTEGER 的长度
    const replacedRawJson = apidoc.item.requestBody.rawJson.replace(/([+-]?\d+)(?=\s*[,}\]])/g, ($1: string) => {
      // 只处理超过安全长度的整数
      const numberStr = $1.replace(/^[+-]/, ''); // 移除符号来计算长度
      if (numberStr.length > MAX_SAFE_INTEGER_LENGTH) {
        const replacedStr = `"${$1}n"`;
        bigNumberMap[`${$1}n`] = `${$1}`;
        return replacedStr;
      }
      return $1; // 安全长度内的数字不做处理
    })
    try {
      const jsonObject = json5.parse(replacedRawJson || 'null');
      await Promise.all(convertStringValueAsync(jsonObject, temporaryVariables, apidoc._id));
      const stringBody = JSON.stringify(jsonObject).replace(/"([+-]?\d+n)"(?=\s*[,}\]])/g, (_, $2) => {
        return bigNumberMap[$2];
      })
      return {
        type: 'json',
        value: stringBody
      };
    } catch (error) {
      changeResponseInfo({
        responseData: {
          canApiflowParseType: 'error',
          errorData: `Body参数JSON数据格式解析错误，原始数据：${replacedRawJson},\n${(error as Error).message}`
        }
      });
      changeRequestState('finish');
      throw new Error((error as Error).message)
    }
  } else if (mode === 'json' && !apidoc.item.requestBody.rawJson.trim()) {
    return undefined;
  }
  if (mode === 'urlencoded') {
    const urlencodedString = await getStringFromParams(urlencoded, objectVariable, { checkSelect: true });
    return {
      type: 'urlencoded',
      value: urlencodedString
    };
  }
  if (mode === 'formdata') {
    const validFormData = apidoc.item.requestBody.formdata.filter((formData: ApidocProperty<'string' | 'file'>) => formData.select && formData.key !== '');
    validFormData.forEach((formData: ApidocProperty<'string' | 'file'>) => {
      changeFormDataErrorInfoById(formData._id, ''); //每次请求前清空错误信息
    })
    const formData = await getFormDataFromFormDataParams(validFormData, objectVariable);
    return {
      type: 'formdata',
      value: formData
    };
  }
  if (mode === 'raw') {
    const { data } = apidoc.item.requestBody.raw;
    const realData = await getCompiledTemplate(data, variables);
    return {
      type: 'raw',
      value: realData
    };
  }
  if (mode === 'binary') {
    const { mode, varValue, binaryValue } = apidoc.item.requestBody.binary;
    if (mode === 'var') {
      const filePath = await getCompiledTemplate(varValue, variables);
      return {
        type: 'binary',
        value: {
          mode: 'var',
          path: filePath
        }
      };
    } else {
      const filePath = binaryValue.path;
      return {
        type: 'binary',
        value: {
          mode: 'file',
          path: filePath
        }
      };
    }
  }
  if (mode === 'none') {
    return undefined;
  }
  console.warn(`${i18n.global.t('未知的请求body类型')}`)
  return undefined;
}
/*
  * 1.从用户定义请求头中获取请求头
  * 2.从公共请求头中获取请求头 
  * 3.从cookie中读取请求头
 */
const getHeaders = async (apidoc: HttpNode, temporaryVariables?: Record<string, unknown> | null) => {
  const variables = getMergedTemplateVariables(temporaryVariables, apidoc._id);
  const commonHeaderStore = useCommonHeader();
  const { defaultHeaders } = useHttpNode();
  const projectNavStore = useProjectNav();
  const projectWorkbenchStore = useProjectWorkbench();
  const projectId = apidoc.projectId || projectWorkbenchStore.projectId;
  const navs = projectNavStore.navs[projectId];
  const currentSelectNav = navs?.find((nav) => nav.selected) || null;
  const commonHeaders = (() => {
    if (!currentSelectNav) {
      return [];
    }
    const defaultCommonHeaders = commonHeaderStore.getCommonHeadersById(currentSelectNav._id);
    const ignoreHeaderIds = commonHeaderCache.getIgnoredCommonHeaderByTabId(projectId, currentSelectNav._id) || [];
    return computeCommonHeaderEffect(defaultCommonHeaders, ignoreHeaderIds).effective;
  })();
  const headers = apidoc.item.headers;
  const headersObject: Record<string, string | null> = {};
  for (let i = 0; i < defaultHeaders.length; i++) {
    const header = defaultHeaders[i];
    if (!header.disabled && !header.select) { //当前请求头可以被取消
      setHeaderValue(headersObject, header.key, null);
    } else if (!header._disableValue && header.value) {
      const realValue = await getCompiledTemplate(header.value, variables);
      setHeaderValue(headersObject, header.key, realValue);
    }
  }
  for (let i = 0; i < commonHeaders.length; i++) {
    const header = commonHeaders[i];
    const realKey = await getCompiledTemplate(header.key, variables);
    if (realKey.trim() === '') {
      continue;
    }
    const realValue = await getCompiledTemplate(header.value, variables);
    setHeaderValue(headersObject, realKey, realValue)
  }
  // const matchedCookies = getMachtedCookies(url);
  // if (matchedCookies.length > 0) {
  //   const cookieHeader = matchedCookies.map(c => `${c.name}=${c.value}`).join('; ');
  //   headersObject['cookie'] = cookieHeader;
  // }
  //用户填写的请求头会覆盖公共请求头
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    if (!header.disabled && !header.select) {
      continue
    }
    const realKey = await getCompiledTemplate(header.key, variables);
    if (realKey.trim() === '') {
      continue;
    }
    const realValue = await getCompiledTemplate(header.value, variables);
    setHeaderValue(headersObject, realKey, realValue)
  }
  return headersObject;
}


const convertPropertyToObject = async (properties: ApidocProperty<'string' | 'file'>[], temporaryVariables?: Record<string, unknown> | null, nodeId?: string): Promise<Record<string, string>> => {
  const result: Record<string, string> = {};
  const variables = getMergedTemplateVariables(temporaryVariables, nodeId);
  for (const prop of properties) {
    if (prop.select && prop.key.trim() !== '') {
      const realKey = await getCompiledTemplate(prop.key, variables);
      const realValue = await getCompiledTemplate(prop.value, variables);
      result[String(realKey)] = String(realValue);
    }
  }
  return result;
};

const toStringValue = (value: unknown): string => {
  if (typeof value === 'string') {
    return value
  }
  const serializedValue = JSON.stringify(value)
  if (serializedValue === undefined) {
    return String(value)
  }
  return serializedValue
}
const convertObjectToProperty = (objectParams: Record<string, unknown>) => {
  const newQueryParams: ApidocProperty<'string'>[] = [];
  Object.keys(objectParams).forEach(key => {
    newQueryParams.push({
      key,
      value: toStringValue(objectParams[key]),
      select: true,
      _id: nanoid(),
      type: 'string',
      required: false,
      description: ''
    });
  })
  return newQueryParams;
}

export const sendRequest = async (options?: { abortSignal?: AbortSignal }) => {
  options?.abortSignal?.throwIfAborted();
  const worker = new preRequestWorker();
  const redirectList = ref<ResponseInfo['redirectList']>([]);
  const projectWorkbenchStore = useProjectWorkbench();
  const httpNodeResponseStore = useHttpNodeResponse();
  httpNodeResponseStore.certificateExpiryRetry = null;
  const projectId = projectWorkbenchStore.projectId;
  const runtimeStore = useRuntime();
  const projectNavStore = useProjectNav();
  const selectedNav = projectNavStore.getSelectedNav(projectWorkbenchStore.projectId);
  const httpNodeStore = useHttpNode();
  const variableStore = useVariable();
  const { updateCookiesBySetCookieHeader, getMachtedCookies } = useCookies();
  const { changeCancelRequestRef } = useHttpNodeRequest()

  // 缓存节流控制
  let lastCacheTime = 0;
  const cacheThrottleDelay = 2000;

  // 清理函数，确保资源释放
  const cleanup = () => {
    worker.terminate();
    options?.abortSignal?.removeEventListener('abort', abortRequest);
  };
  const abortRequest = () => { cleanup(); stopRequest(); };
  options?.abortSignal?.addEventListener('abort', abortRequest, { once: true });
  const {
    changeResponseInfo,
    changeResponseBody,
    changeResponseCacheAllowed,
    changeRequestState,
    changeLoadingProcess,
    addStreamData,
    changeFileBlobUrl
  } = useHttpNodeResponse()
  changeLoadingProcess({
    total: 0,
    transferred: 0,
    percent: 0,
  })
  const copiedApidoc = cloneDeep(toRaw(httpNodeStore.$state.httpNodeInfo));
  const preSendMethod = getMethod(copiedApidoc);
  const preSendUrl = await getUrl(copiedApidoc);
  trackEvent('http_request_sent', { method: preSendMethod, node_id: copiedApidoc._id });
  const preSendBody = await getBody(copiedApidoc);
  const preSendHeaders = await getHeaders(copiedApidoc);
  const objUrlencoded = await convertPropertyToObject(copiedApidoc.item.requestBody.urlencoded, null, copiedApidoc._id);
  const objPaths = await convertPropertyToObject(copiedApidoc.item.paths, null, copiedApidoc._id);
  const objQueryParams = await convertPropertyToObject(copiedApidoc.item.queryParams, null, copiedApidoc._id);
  changeRequestState('sending');
  const matchedCookies = getMachtedCookies(preSendUrl);
  const objCookies = await convertPropertyToObject(matchedCookies.map(cookie => ({
    key: safeDecodeURIComponent(cookie.name),
    value: safeDecodeURIComponent(cookie.value),
    select: true
  })) as ApidocProperty<"string">[], null, copiedApidoc._id)
  const preRequestSessionStorage = httpNodeCache.getPreRequestSessionStorage(projectId);
  const preRequestLocalStorage = httpNodeCache.getPreRequestLocalStorage(projectId);
  let finalSendHeaders = preSendHeaders;
  let isHeaderEditedByPreRequest = false;

  let finalCookies = objCookies;
  let isCookieEditedByPreRequest = false;
  let requestTemporaryVariables: Record<string, unknown> | null = variableStore.getRequestTemporaryVariables(copiedApidoc._id);
  const normalizeCookieHeader = (cookieHeader: string) => {
    return cookieHeader
      .split(';')
      .map((cookieItem) => cookieItem.trim())
      .filter((cookieItem) => cookieItem !== '')
      .map((cookieItem) => {
        const equalIndex = cookieItem.indexOf('=');
        if (equalIndex === -1) {
          return encodeURIComponent(safeDecodeURIComponent(cookieItem));
        }
        const rawKey = cookieItem.slice(0, equalIndex).trim();
        const rawValue = cookieItem.slice(equalIndex + 1).trim();
        return `${encodeURIComponent(safeDecodeURIComponent(rawKey))}=${encodeURIComponent(safeDecodeURIComponent(rawValue))}`;
      })
      .join('; ');
  };
  const httpNodeConfigStore = useHttpNodeConfig();
  const httpNodeConfigData = httpNodeConfigStore.currentHttpNodeConfig;
  const applyAfterScriptVariables = async (updatedVariables: Record<string, unknown>) => {
    const nextVariables = cloneDeep(variableStore.variables);
    Object.entries(updatedVariables).forEach(([key, value]) => {
      const existed = nextVariables.find(item => item.name === key);
      const valueInfo = (() => {
        if (value === null) {
          return { type: 'null' as const, value: 'null' };
        }
        if (typeof value === 'number') {
          return { type: 'number' as const, value: String(value) };
        }
        if (typeof value === 'boolean') {
          return { type: 'boolean' as const, value: value ? 'true' : 'false' };
        }
        if (typeof value === 'string') {
          return { type: 'string' as const, value };
        }
        const stringified = JSON.stringify(value);
        return { type: 'string' as const, value: stringified ?? String(value) };
      })();
      if (existed) {
        existed.type = valueInfo.type;
        existed.value = valueInfo.value;
      } else {
        nextVariables.push({
          _id: nanoid(),
          projectId,
          name: key,
          type: valueInfo.type,
          value: valueInfo.value,
          fileValue: {
            name: '',
            path: '',
            fileType: '',
          }
        });
      }
    });
    await variableStore.replaceVariables(nextVariables);
  }
  //实际发送请求
  const invokeRequest = async () => {
    if (options?.abortSignal?.aborted) { cleanup(); return; }
    if (!isHeaderEditedByPreRequest) {
      finalSendHeaders = await getHeaders(copiedApidoc, requestTemporaryVariables);
    }
    const method = getMethod(copiedApidoc);
    const url = await getUrl(copiedApidoc, requestTemporaryVariables);
    const body = await getBody(copiedApidoc, requestTemporaryVariables);
    if (!isCookieEditedByPreRequest) {
      const latestMatchedCookies = getMachtedCookies(url);
      finalCookies = await convertPropertyToObject(latestMatchedCookies.map(cookie => ({
        key: safeDecodeURIComponent(cookie.name),
        value: safeDecodeURIComponent(cookie.value),
        select: true
      })) as ApidocProperty<'string'>[], requestTemporaryVariables, copiedApidoc._id);
    }
    const currentCookieHeader = getHeaderValue(finalSendHeaders, 'cookie');
    if (typeof currentCookieHeader === 'string') {
      const normalizedCookieHeader = normalizeCookieHeader(currentCookieHeader);
      if (normalizedCookieHeader === '') {
        deleteHeaderValue(finalSendHeaders, 'cookie');
      } else {
        setHeaderValue(finalSendHeaders, findHeaderKey(finalSendHeaders, 'cookie') || 'Cookie', normalizedCookieHeader);
      }
    }
    // 只有当用户未在 headers 中配置 cookie 时，才使用 cookie store 的值
    const nextCookieHeader = getHeaderValue(finalSendHeaders, 'cookie');
    if (nextCookieHeader === undefined || nextCookieHeader === null) {
      if (Object.values(finalCookies).length > 0) {
        setHeaderValue(finalSendHeaders, 'Cookie', Object.entries(finalCookies)
          .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
          .join('; '));
      } else {
        deleteHeaderValue(finalSendHeaders, 'cookie');
      }
    }
    // 注入 User-Agent 配置
    if (!getHeaderValue(finalSendHeaders, 'user-agent') && httpNodeConfigData.userAgent) {
      setHeaderValue(finalSendHeaders, 'User-Agent', httpNodeConfigData.userAgent);
    }

    //构建请求参数
    const requestOptions: HttpRequestOptions = {
      url,
      method,
      timeout: 60000,
      body,
      headers: finalSendHeaders,
      followRedirect: httpNodeConfigData.followRedirect,
      maxRedirects: httpNodeConfigData.maxRedirects,
      maxSendFileSize: httpNodeConfigData.maxSendFileSize,
      signal(cancelRequest) {
        changeCancelRequestRef(cancelRequest);
      },
      onAbort: () => {
        changeRequestState('finish');
        // 如果是流式返回的数据，则不显示请求已取消的消息
        if (httpNodeResponseStore.responseInfo.headers['transfer-encoding'] === 'chunked') {
          return;
        }
        changeResponseInfo({
          responseData: {
            canApiflowParseType: 'error',
            errorData: i18n.global.t('请求已取消')
          }
        });
      },
      onError: (err, canRetryCertificateExpiry) => {
        cleanup(); // 清理 worker
        changeResponseInfo({
          redirectList: [],
          responseData: {
            canApiflowParseType: 'error',
            errorData: err.message
          }
        });
        if (canRetryCertificateExpiry && !options?.abortSignal && isDesktop()
          && projectWorkbenchStore.projectId === projectId
          && projectNavStore.getSelectedNav(projectId)?._id === selectedNav?._id) {
          httpNodeResponseStore.certificateExpiryRetry = {
            origin: new URL(url).origin,
            run: () => {
              httpNodeResponseStore.clearResponse();
              changeRequestState('sending');
              void window.desktopAPI?.sendRequest({ ...requestOptions, allowExpiredCertificateOnce: true });
            },
          };
        }
        changeRequestState('finish');
      },
      beforeRedirect: (options: RedirectOptions) => {
        const { plainResponse, requestHeaders, method } = options;
        const responseHeaders: Record<string, string> = {};
        plainResponse.rawHeaders.forEach((value, index) => {
          if (index % 2 === 0) {
            responseHeaders[value.toLowerCase()] = plainResponse.rawHeaders[index + 1] || '';
          }
        });
        redirectList.value.push({
          responseHeaders,
          requestHeaders,
          statusCode: plainResponse.statusCode,
          method,
          url: plainResponse.url,
        })
      },
      beforeRetry: () => {
      },
      onReadFileFormDataError(options: { id: string, msg: string, fullMsg: string }) {
        cleanup(); // 清理 worker
        httpNodeStore.changeFormDataErrorInfoById(options.id, options.msg);
        changeResponseInfo({
          responseData: {
            canApiflowParseType: 'error',
            errorData: options.fullMsg
          }
        });
        changeRequestState('finish');
      },
      onReadBinaryDataError(options: { msg: string, fullMsg: string }) {
        cleanup(); // 清理 worker
        changeResponseInfo({
          responseData: {
            canApiflowParseType: 'error',
            errorData: options.fullMsg
          }
        });
        changeRequestState('finish');
      },
      onResponse(responseInfo) {
        changeResponseInfo(responseInfo);
        changeRequestState('response');
      },
      onResponseData(chunkWithTimestampe, loadedLength, totalLength) {
        addStreamData(chunkWithTimestampe)
        changeResponseInfo({
          bodyByteLength: httpNodeResponseStore.responseInfo.bodyByteLength + chunkWithTimestampe.chunk.byteLength,
        })
        changeLoadingProcess({
          total: totalLength || (httpNodeResponseStore.responseInfo.bodyByteLength + chunkWithTimestampe.chunk.byteLength),
          transferred: loadedLength,
          percent: loadedLength / totalLength
        })

        // 使用节流机制优化缓存操作，避免高频率的深拷贝和缓存写入
        const now = Date.now();
        if (now - lastCacheTime >= cacheThrottleDelay) {
          lastCacheTime = now;
          // 只有在数据大小合理的情况下才进行深拷贝和缓存
          if (httpNodeResponseStore.responseInfo.bodyByteLength <= config.cacheConfig.httpNodeResponseCache.singleResponseBodySize) {
            httpResponseCache.setResponse(selectedNav?._id ?? '', httpNodeResponseStore.responseInfo);
          }
        }
      },
      onResponseEnd(responseInfo) {
        const rawBody = responseInfo.body;
        const setCookieStrList = responseInfo.headers['set-cookie'] || [];
        changeRequestState('finish');
        // 添加发送历史记录
        sendHistoryCache.addSendHistory({
          nodeId: copiedApidoc._id,
          nodeName: copiedApidoc.info.name,
          nodeType: 'http',
          method: copiedApidoc.item.method,
          url: copiedApidoc.item.url.path,
          operatorName: 'me',
          networkType: runtimeStore.networkMode
        });
        changeResponseBody(responseInfo.body)
        responseInfo.body = null; // 不存储body防止数据量过大
        responseInfo.redirectList = cloneDeep(redirectList.value); // 记录重定向列表
        changeResponseInfo(responseInfo);
        changeFileBlobUrl(rawBody as Uint8Array, responseInfo.contentType);
        updateCookiesBySetCookieHeader(setCookieStrList, url, projectId);
        const storedResponseInfo = cloneDeep(responseInfo);
        storedResponseInfo.body = rawBody;
        if (responseInfo.bodyByteLength > config.cacheConfig.httpNodeResponseCache.singleResponseBodySize) {
          storedResponseInfo.body = [];
          storedResponseInfo.responseData.textData = '';
          storedResponseInfo.responseData.jsonData = '';
          storedResponseInfo.responseData.fileData = {
            url: "",
            name: "",
            ext: ''
          };
          storedResponseInfo.responseData.canApiflowParseType = 'cachedBodyIsTooLarge';
          changeResponseCacheAllowed(selectedNav?._id ?? '', false);
        } else {
          changeResponseCacheAllowed(selectedNav?._id ?? '', true);
        }
        httpResponseCache.setResponse(selectedNav?._id ?? '', storedResponseInfo);
        const afterScript = copiedApidoc.afterRequest.raw;
        if (afterScript && afterScript.trim()) {
          const responseText = responseInfo.responseData.textData || '';
          const responseJson = responseInfo.responseData.jsonData || '';
          const responseBody = responseText || responseJson || (typeof rawBody === 'string' ? rawBody : '');
          const afterRequestLocalStorage = httpNodeCache.getPreRequestLocalStorage(projectId);
          const afterRequestSessionStorage = httpNodeCache.getPreRequestSessionStorage(projectId);
          (async () => {
            const latestUrlencoded = await convertPropertyToObject(copiedApidoc.item.requestBody.urlencoded, requestTemporaryVariables, copiedApidoc._id);
            const latestPaths = await convertPropertyToObject(copiedApidoc.item.paths, requestTemporaryVariables, copiedApidoc._id);
            const latestQueryParams = await convertPropertyToObject(copiedApidoc.item.queryParams, requestTemporaryVariables, copiedApidoc._id);
            const latestMatchedCookies = getMachtedCookies(url);
            const afterScriptCookies = await convertPropertyToObject(latestMatchedCookies.map(cookie => ({
              key: safeDecodeURIComponent(cookie.name),
              value: safeDecodeURIComponent(cookie.value),
              select: true
            })) as ApidocProperty<"string">[], requestTemporaryVariables, copiedApidoc._id);
            const responseCookies = setCookieStrList.reduce((acc, cookieStr) => {
              const parsedCookie = parse([cookieStr], { map: false })[0];
              if (parsedCookie?.name) {
                acc[safeDecodeURIComponent(parsedCookie.name)] = safeDecodeURIComponent(parsedCookie.value || '');
              }
              return acc;
            }, {} as Record<string, string>);
            const afterScriptResult = await executeHttpAfterScript(
              {
                _id: copiedApidoc._id,
                projectId,
                item: {
                  method,
                  url,
                  paths: latestPaths,
                  queryParams: latestQueryParams,
                  requestBody: {
                    json: body?.type === 'json' ? body.value : '{}',
                    formdata: body?.type === 'formdata' ? body.value : [],
                    urlencoded: body?.type === 'urlencoded' ? latestUrlencoded : {},
                    raw: body?.type === 'raw' ? body.value : '',
                    binary: body?.type === 'binary' ? body.value : { mode: 'var', path: '' },
                  },
                  headers: finalSendHeaders,
                  bodyType: copiedApidoc.item.requestBody.mode,
                },
              },
              {
                statusCode: responseInfo.statusCode,
                headers: responseInfo.headers,
                cookies: Object.keys(responseCookies).length > 0 ? responseCookies : afterScriptCookies,
                rt: responseInfo.rt,
                size: responseInfo.bodyByteLength,
                ip: responseInfo.ip,
                text: responseText,
                json: responseJson,
                body: responseBody,
              },
              await getObjectVariable(variableStore.variables),
              afterScriptCookies,
              afterRequestLocalStorage,
              afterRequestSessionStorage,
              projectId,
              afterScript
            );
            if (!afterScriptResult.success) {
              changeResponseInfo({
                responseData: {
                  canApiflowParseType: 'error',
                  errorData: i18n.global.t('后置脚本执行失败') + `: ${afterScriptResult.error?.message || ''}`
                }
              });
              return;
            }
            if (afterScriptResult.updatedVariables) {
              await applyAfterScriptVariables(afterScriptResult.updatedVariables);
            }
          })();
        }
        cleanup(); // 请求完成后清理 worker
      },
    };

    //根据环境选择请求方式
    if (options?.abortSignal?.aborted) { cleanup(); return; }
    if (isDesktop()) {
      //Tauri模式：使用IPC调用主进程
      window.desktopAPI?.sendRequest(requestOptions);
    } else {
      //Web模式：使用服务端代理
      await webRequest(requestOptions);
    }
  }
  if (!copiedApidoc.preRequest.raw.trim()) {
    // 没有前置脚本，直接发送请求
    invokeRequest();
    return;
  }
  // console.log(JSONbig.parse(preSendBody.value))
  const environmentStore = useEnvironment();
  const globalVariables = await getObjectVariable(variableStore.variables);
  const currentEnvironmentVariables = environmentStore.buildCurrentEnvironmentVariableObject();
  const currentScriptVariables = {
    ...globalVariables,
    ...currentEnvironmentVariables,
    ...variableStore.getRequestTemporaryVariables(copiedApidoc._id),
  };
  const initDataMessage: InitDataMessage = {
    type: 'initData',
    reqeustInfo: {
      _id: copiedApidoc._id,
      projectId,
      name: copiedApidoc.info.name,
      item: {
        method: preSendMethod,
        url: preSendUrl,
        path: copiedApidoc.item.url.path,
        paths: objPaths,
        queryParams: objQueryParams,
        requestBody: {
          json: preSendBody?.type === 'json' ? preSendBody.value : '{}',
          formdata: preSendBody?.type === 'formdata' ? preSendBody.value : [],
          urlencoded: preSendBody?.type === 'urlencoded' ? objUrlencoded : {},
          raw: preSendBody?.type === 'raw' ? preSendBody.value : '',
          binary: preSendBody?.type === 'binary' ? preSendBody.value : {
            mode: 'var',
            path: ''
          },
        },
        headers: preSendHeaders,
        bodyType: copiedApidoc.item.requestBody.mode
      }
    },
    variables: currentScriptVariables,
    envs: {
      ...currentScriptVariables,
    },
    currentEnv: currentEnvironmentVariables,
    cookies: objCookies,
    localStorage: preRequestLocalStorage,
    sessionStorage: preRequestSessionStorage
  }
  // 处理前置脚本
  if (options?.abortSignal?.aborted) { cleanup(); return; }
  worker.postMessage(initDataMessage);
  // 监听脚本处理
  worker.addEventListener('message', async (e: MessageEvent<ReceivedEvent>) => {
    if (e.data.type === 'pre-request-init-success') {
      worker.postMessage({
        type: 'eval',
        code: copiedApidoc.preRequest.raw
      })
    }
    if (e.data.type === 'pre-request-eval-error') {
      cleanup(); // 前置脚本错误时清理 worker
      changeResponseInfo({
        responseData: {
          canApiflowParseType: 'error',
          errorData: `前置脚本执行错误: ${JSON.stringify(e.data.value)}`
        }
      });
      changeRequestState('finish');
      return;
    } else if (e.data.type === 'pre-request-set-query-params') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.queryParams = newParams;
    } else if (e.data.type === 'pre-request-delete-query-params') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.queryParams = newParams;
    } else if (e.data.type === 'pre-request-set-header-params') {
      const evaledParams = e.data.value;
      finalSendHeaders = evaledParams;
      isHeaderEditedByPreRequest = true;
    } else if (e.data.type === 'pre-request-delete-header-params') {
      const evaledParams = e.data.value;
      finalSendHeaders = evaledParams;
      isHeaderEditedByPreRequest = true;
    } else if (e.data.type === 'pre-request-set-path-params') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.paths = newParams;
    } else if (e.data.type === 'pre-request-delete-path-params') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.paths = newParams;
    } else if (e.data.type === 'pre-request-delete-json-params') {
      copiedApidoc.item.requestBody.rawJson = e.data.value;
    } else if (e.data.type === 'pre-request-set-json-params') {
      copiedApidoc.item.requestBody.rawJson = e.data.value;
    } else if (e.data.type === 'pre-request-delete-urlencoded') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.requestBody.urlencoded = newParams;
    } else if (e.data.type === 'pre-request-set-urlencoded') {
      const evaledParams = e.data.value;
      const newParams = convertObjectToProperty(evaledParams);
      copiedApidoc.item.requestBody.urlencoded = newParams;
    } else if (e.data.type === 'pre-request-set-method') {
      copiedApidoc.item.method = e.data.value as Method;
    } else if (e.data.type === 'pre-request-set-raw-body') {
      copiedApidoc.item.requestBody.raw.data = e.data.value;
    } else if (e.data.type === 'pre-request-set-binary-body') {
      const { mode, path } = e.data.value;
      copiedApidoc.item.requestBody.binary = {
        mode,
        varValue: mode === 'var' ? path : '',
        binaryValue: mode === 'file' ? { path, raw: '', id: nanoid() } : { path: '', raw: '', id: nanoid() }
      };
    } else if (e.data.type === 'pre-request-set-formdata' || e.data.type === 'pre-request-delete-formdata') {
      const evaledValue = e.data.value;
      const newParams: ApidocProperty<'string' | 'file'>[] = [];
      Object.keys(evaledValue).forEach(key => {
        const value = evaledValue[key];
        newParams.push({
          select: true,
          _id: nanoid(),
          required: false,
          description: '',
          key,
          value: value.value,
          type: value.type,
        })
      })
      copiedApidoc.item.requestBody.formdata = newParams
    } else if (e.data.type === 'pre-request-set-url') {
      copiedApidoc.item.url.prefix = '';
      copiedApidoc.item.url.path = e.data.value;
    } else if (e.data.type === 'pre-request-set-path') {
      // 尝试从编译后的 URL 中获取 origin
      let origin = '';
      try {
        origin = new URL(preSendUrl).origin;
      } catch {
        // 如果编译后的 URL 解析失败，尝试从原始 URL 中获取
        const originalUrl = copiedApidoc.item.url.prefix + copiedApidoc.item.url.path;
        try {
          origin = new URL(originalUrl).origin;
        } catch {
          // 如果原始 URL 也无法解析，尝试添加协议后再解析
          try {
            origin = new URL('http://' + originalUrl).origin;
          } catch {
            origin = '';
          }
        }
      }
      copiedApidoc.item.url.prefix = origin;
      copiedApidoc.item.url.path = e.data.value;
    } else if (e.data.type === 'pre-request-set-cookie') {
      finalCookies = e.data.value;
      isCookieEditedByPreRequest = true;
    } else if (e.data.type === 'pre-request-delete-cookie') {
      finalCookies = e.data.value;
      isCookieEditedByPreRequest = true;
    } else if (e.data.type === 'pre-request-set-variable') {
      requestTemporaryVariables = { ...variableStore.getRequestTemporaryVariables(copiedApidoc._id), ...e.data.value };
    } else if (e.data.type === 'pre-request-delete-variable') {
      requestTemporaryVariables = { ...variableStore.getRequestTemporaryVariables(copiedApidoc._id), ...e.data.value };
    } else if (e.data.type === 'pre-request-set-session-storage') {
      httpNodeCache.setPreRequestSessionStorage(projectId, e.data.value);
    } else if (e.data.type === 'pre-request-delete-session-storage') {
      httpNodeCache.setPreRequestSessionStorage(projectId, {});
    } else if (e.data.type === 'pre-request-set-local-storage') {
      httpNodeCache.setPreRequestLocalStorage(projectId, e.data.value);
    } else if (e.data.type === 'pre-request-delete-local-storage') {
      httpNodeCache.setPreRequestLocalStorage(projectId, {});
    } else if (e.data.type === 'pre-request-http-request') {
      const { requestId, options } = e.data.value;
      try {
        let response;
        //根据环境选择请求方式
        if (isDesktop()) {
          //Tauri模式：使用IPC调用主进程的afHttpRequest
          response = await window.desktopAPI?.afHttpRequest(options);
        } else {
          //Web模式：使用webRequest (前置脚本中的HTTP请求也通过代理)
          //注意：这里需要将回调式API转换为Promise式
          response = await new Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: string; contentType: string }>((resolve, reject) => {
            const requestOptions = ({
              ...options,
              onResponse: (_responseInfo: ResponseInfo) => {
                //收集响应信息但不触发原始回调
              },
              onResponseEnd: (responseInfo: ResponseInfo) => {
                //前置脚本HTTP请求只需要返回基本信息
                resolve({
                  statusCode: responseInfo.statusCode,
                  headers: responseInfo.headers,
                  body: responseInfo.responseData.textData || responseInfo.responseData.jsonData || '',
                  contentType: responseInfo.contentType
                });
              },
              onError: (err: Error) => {
                reject(err);
              }
            } as unknown) as HttpRequestOptions;
            webRequest(requestOptions);
          });
        }

        if (!response) {
          worker.postMessage({
            type: 'pre-request-http-error',
            value: {
              requestId,
              message: 'HTTP请求不可用',
            }
          });
          return;
        }
        worker.postMessage({
          type: 'pre-request-http-response',
          value: {
            requestId,
            response,
          }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        worker.postMessage({
          type: 'pre-request-http-error',
          value: {
            requestId,
            message,
          }
        });
      }
    }
  })
  worker.addEventListener('message', async (e: MessageEvent<OnEvalSuccess>) => {
    if (e.data.type === 'pre-request-eval-success') {
      invokeRequest()
    }
  });
  worker.addEventListener('error', (error) => {
    changeResponseInfo({
      responseData: {
        canApiflowParseType: 'error',
        errorData: `Pre-request script error: ${error.message}`
      }
    });
    changeRequestState('finish');
  });
  worker.addEventListener('messageerror', () => {
    changeResponseInfo({
      responseData: {
        canApiflowParseType: 'error',
        errorData: 'Pre-request script message error: Failed to deserialize message'
      }
    });
    changeRequestState('finish');
  });
}

export const stopRequest = (): void => {
  const httpNodeResponseStore = useHttpNodeResponse()
  const { changeRequestState } = httpNodeResponseStore
  const { cancelRequest } = useHttpNodeRequest()
  changeRequestState('waiting');
  cancelRequest();
}
