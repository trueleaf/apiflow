import { i18n } from '@/i18n';

// 将原生客户端和 Web 代理的证书错误转换为可读提示
export const getCertificateErrorMessage = (code: unknown): string | undefined => {
  const t = i18n.global.t;
  switch (code) {
    case 'TLS_CERT_EXPIRED':
    case 'CERT_HAS_EXPIRED':
      return t('HTTPS 证书已过期');
    case 'TLS_CERT_HOSTNAME_MISMATCH':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return t('HTTPS 证书与请求域名不匹配');
    case 'TLS_CERT_UNTRUSTED':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_GET_ISSUER_CERT':
    case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'CERT_UNTRUSTED':
      return t('HTTPS 证书颁发机构不受信任');
    case 'TLS_CERT_NOT_YET_VALID':
    case 'CERT_NOT_YET_VALID':
      return t('HTTPS 证书尚未生效');
    case 'TLS_CERT_INVALID':
      return t('HTTPS 证书校验失败');
  }
};
