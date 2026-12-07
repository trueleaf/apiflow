use reqwest::{Client, Url};
use rustls::{
    client::{danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier}, WebPkiServerVerifier},
    pki_types::{CertificateDer, ServerName, UnixTime},
    CertificateError, ClientConfig, DigitallySignedStruct, Error as TlsError, RootCertStore,
    SignatureScheme,
};
use std::{error::Error, io, sync::Arc};
use x509_cert::{der::Decode, Certificate};

pub const CERTIFICATE_EXPIRED: &str = "TLS_CERT_EXPIRED";

// 从连接错误链提取证书错误类型
pub fn certificate_error_code(error: &reqwest::Error) -> Option<&'static str> {
    let mut cause: Option<&(dyn Error + 'static)> = Some(error);
    while let Some(current) = cause {
        if let Some(TlsError::InvalidCertificate(error)) = current.downcast_ref::<TlsError>() {
            return Some(match error {
                CertificateError::Expired | CertificateError::ExpiredContext { .. } => CERTIFICATE_EXPIRED,
                CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. } => "TLS_CERT_HOSTNAME_MISMATCH",
                CertificateError::UnknownIssuer => "TLS_CERT_UNTRUSTED",
                CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. } => "TLS_CERT_NOT_YET_VALID",
                _ => "TLS_CERT_INVALID",
            });
        }
        cause = current.downcast_ref::<io::Error>()
            .and_then(io::Error::get_ref)
            .map(|inner| inner as &(dyn Error + 'static))
            .or_else(|| current.source());
    }
    None
}
#[derive(Debug)]
struct ExpiredLeafVerifier {
    server_name: ServerName<'static>,
    standard: Arc<WebPkiServerVerifier>,
}
impl ServerCertVerifier for ExpiredLeafVerifier {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let strict = self.standard.verify_server_cert(leaf, intermediates, server_name, ocsp_response, now);
        if server_name != &self.server_name || !matches!(
            strict,
            Err(TlsError::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }))
        ) {
            return strict;
        }
        let leaf_certificate = Certificate::from_der(leaf.as_ref())
            .map_err(|_| TlsError::InvalidCertificate(CertificateError::BadEncoding))?;
        let expires = leaf_certificate.tbs_certificate.validity.not_after.to_unix_duration();
        if expires.as_secs() >= now.as_secs() {
            return strict;
        }
        // 仅回溯叶证书的有效期，中间证书还必须在当前时间有效
        let current_intermediates: Vec<_> = intermediates.iter().filter(|der| {
            Certificate::from_der(der.as_ref()).is_ok_and(|certificate| {
                let validity = certificate.tbs_certificate.validity;
                validity.not_before.to_unix_duration().as_secs() <= now.as_secs()
                    && now.as_secs() <= validity.not_after.to_unix_duration().as_secs()
            })
        }).cloned().collect();
        self.standard.verify_server_cert(
            leaf, &current_intermediates, server_name, ocsp_response, UnixTime::since_unix_epoch(expires),
        )
    }
    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, signature: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        self.standard.verify_tls12_signature(message, cert, signature)
    }
    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, signature: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        self.standard.verify_tls13_signature(message, cert, signature)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.standard.supported_verify_schemes()
    }
}
// 创建仅供本次请求使用的证书校验客户端
pub fn create_expiry_retry_client(url: &Url, roots: RootCertStore) -> Result<Client, String> {
    let host = url.host_str().ok_or("MISSING_HOST")?.trim_matches(['[', ']']);
    let server_name = ServerName::try_from(host.to_owned()).map_err(|error| error.to_string())?;
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let standard = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider.clone())
        .build().map_err(|error| error.to_string())?;
    let mut tls = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions().map_err(|error| error.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(ExpiredLeafVerifier { server_name, standard }))
        .with_no_client_auth();
    tls.alpn_protocols = vec![b"http/1.1".to_vec()];
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .use_preconfigured_tls(tls)
        .build().map_err(|error| error.to_string())
}
