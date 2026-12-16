//! Scryfall, reached from Rust instead of the webview: the card API through
//! the `scryfall_request` command, and card images through the
//! `scryfall-img` URI scheme, which `fetch()` and `<img>` can both load.
//!
//! Neither is a general proxy. The API is fixed to `api.scryfall.com` and its
//! `/cards/` routes; images to `cards.scryfall.io`.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use url::Url;

use crate::http;

/// The URI scheme card images load through. The page builds its URLs with
/// `convertFileSrc(uri, "scryfall-img")` (src/desktop/scryfall.ts).
pub const IMAGE_SCHEME: &str = "scryfall-img";

const API_HOST: &str = "api.scryfall.com";
const IMAGE_HOST: &str = "cards.scryfall.io";

/// A `/cards/collection` reply of 75 cards is well under this.
const MAX_API_BYTES: usize = 32 * 1024 * 1024;
/// Scryfall's largest images, the full-size PNGs, are a few megabytes.
const MAX_IMAGE_BYTES: usize = 32 * 1024 * 1024;

pub struct ScryfallClient(reqwest::Client);

impl ScryfallClient {
    pub fn new(app_version: &str) -> Result<Self, reqwest::Error> {
        // Scryfall asks every client that isn't a browser to name itself.
        reqwest::Client::builder()
            .user_agent(format!("CardReaderLive/{app_version}"))
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::limited(3))
            .build()
            .map(Self)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "UPPERCASE")]
pub enum ScryfallMethod {
    Get,
    Post,
}

/// Whatever Scryfall answered, errors included: the page reads the status the
/// way it reads a fetch `Response`, and some misses (a card with no printing
/// in a language) are expected.
#[derive(Debug, Serialize)]
pub struct ScryfallReply {
    status: u16,
    /// The JSON body, or null when there wasn't one.
    body: Value,
}

/// A request that got no answer from Scryfall at all.
#[derive(Debug, Serialize)]
pub struct ScryfallError {
    message: String,
}

impl ScryfallError {
    fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

/// Checks a Scryfall API URL. It's a whole URL rather than a route name
/// because paged searches continue at Scryfall's own `next_page` URLs.
fn api_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "That isn't a valid Scryfall URL.")?;
    if url.scheme() != "https" || url.host_str() != Some(API_HOST) || url.port().is_some() {
        return Err(format!("Only https://{API_HOST} can be reached."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("The URL can't contain a username or password.".into());
    }
    if !url.path().starts_with("/cards/") {
        return Err("Only Scryfall's card routes can be reached.".into());
    }
    Ok(url)
}

#[tauri::command]
pub async fn scryfall_request(
    client: tauri::State<'_, ScryfallClient>,
    url: String,
    method: ScryfallMethod,
    body: Option<Value>,
) -> Result<ScryfallReply, ScryfallError> {
    let url = api_url(&url).map_err(ScryfallError::new)?;

    let request = match method {
        ScryfallMethod::Get => client.0.get(url),
        ScryfallMethod::Post => client.0.post(url).json(&body.unwrap_or(Value::Null)),
    };

    let response = request
        // Scryfall asks API clients to say they take JSON.
        .header(header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|error| ScryfallError::new(http::send_error_message(error)))?;
    let status = response.status().as_u16();
    let bytes = http::read_capped(response, MAX_API_BYTES)
        .await
        .map_err(ScryfallError::new)?;

    Ok(ScryfallReply {
        status,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    })
}

/// The image URL a `scryfall-img` request carries: its path is one
/// percent-encoded segment holding the whole `cards.scryfall.io` URL.
fn image_url(request_path: &str) -> Result<Url, String> {
    let encoded = request_path.trim_start_matches('/');
    let decoded = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|_| "The image URL isn't valid UTF-8.")?;
    let url = Url::parse(&decoded).map_err(|_| "That isn't a valid image URL.")?;
    if url.scheme() != "https" || url.host_str() != Some(IMAGE_HOST) || url.port().is_some() {
        return Err(format!("Only https://{IMAGE_HOST} images can be loaded."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("The URL can't contain a username or password.".into());
    }
    Ok(url)
}

fn image_response(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        // The page's origin isn't this scheme's, and its fetch() needs this.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("a response built from a status and static headers")
}

fn image_error(status: StatusCode, message: impl Into<String>) -> Response<Vec<u8>> {
    image_response(status, "text/plain", message.into().into_bytes())
}

async fn fetch_image(client: &ScryfallClient, request_path: &str) -> Response<Vec<u8>> {
    let url = match image_url(request_path) {
        Ok(url) => url,
        Err(message) => return image_error(StatusCode::BAD_REQUEST, message),
    };

    let response = match client.0.get(url).send().await {
        Ok(response) => response,
        Err(error) => return image_error(StatusCode::BAD_GATEWAY, http::send_error_message(error)),
    };

    let status = response.status();
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_owned();

    match http::read_capped(response, MAX_IMAGE_BYTES).await {
        Ok(body) => {
            let mut response = image_response(status, &content_type, body);
            if status.is_success() {
                // Scryfall changes an image's URL when the image changes.
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    header::HeaderValue::from_static("public, max-age=86400"),
                );
            }
            response
        }
        Err(message) => image_error(StatusCode::BAD_GATEWAY, message),
    }
}

/// The answer to a CORS preflight. A `fetch()` that sends any header beyond
/// the simple ones (Sentry's `sentry-trace` and `baggage`, say) asks first,
/// and must not be sent to Scryfall as an image request.
fn preflight_response() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
        .header(header::ACCESS_CONTROL_MAX_AGE, "86400")
        .body(Vec::new())
        .expect("a response built from a status and static headers")
}

/// Serves one `scryfall-img` request from Scryfall's image host.
pub fn handle_image_request<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    match *request.method() {
        Method::GET => {}
        Method::OPTIONS => return responder.respond(preflight_response()),
        _ => {
            return responder.respond(image_error(
                StatusCode::METHOD_NOT_ALLOWED,
                "Images can only be fetched with GET.",
            ))
        }
    }

    let app = context.app_handle().clone();
    let path = request.uri().path().to_owned();
    tauri::async_runtime::spawn(async move {
        let client = app.state::<ScryfallClient>();
        responder.respond(fetch_image(&client, &path).await);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_the_card_routes() {
        assert!(api_url("https://api.scryfall.com/cards/collection").is_ok());
        assert!(api_url("https://api.scryfall.com/cards/mh3/123/ja").is_ok());
        let page = api_url(
            "https://api.scryfall.com/cards/search?q=%21%22Sol+Ring%22&unique=prints&page=2",
        )
        .unwrap();
        assert_eq!(page.query_pairs().count(), 3);
    }

    #[test]
    fn rejects_other_api_urls() {
        assert!(api_url("http://api.scryfall.com/cards/collection").is_err());
        assert!(api_url("https://api.scryfall.com:8443/cards/collection").is_err());
        assert!(api_url("https://scryfall.com/cards/collection").is_err());
        assert!(api_url("https://api.scryfall.com.evil.test/cards/collection").is_err());
        assert!(api_url("https://user:pass@api.scryfall.com/cards/collection").is_err());
        assert!(api_url("https://api.scryfall.com/sets").is_err());
        assert!(api_url("https://api.scryfall.com/cards").is_err());
        assert!(api_url("not a url").is_err());
    }

    #[test]
    fn methods_come_in_upper_case() {
        let method: ScryfallMethod = serde_json::from_str("\"POST\"").unwrap();
        assert_eq!(method, ScryfallMethod::Post);
        assert!(serde_json::from_str::<ScryfallMethod>("\"DELETE\"").is_err());
    }

    #[test]
    fn preflight_allows_any_header() {
        let response = preflight_response();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let headers = response.headers();
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_METHODS], "GET");
        assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_HEADERS], "*");
    }

    /// What `encodeURIComponent` makes of an image URL.
    fn encode(url: &str) -> String {
        percent_encoding::utf8_percent_encode(url, percent_encoding::NON_ALPHANUMERIC).to_string()
    }

    #[test]
    fn decodes_image_urls() {
        let original = "https://cards.scryfall.io/png/front/6/d/6da045f8.png?1562086395";
        let url = image_url(&format!("/{}", encode(original))).unwrap();
        assert_eq!(url.as_str(), original);
    }

    #[test]
    fn rejects_other_image_urls() {
        for url in [
            "http://cards.scryfall.io/png/front/a.png",
            "https://api.scryfall.com/cards/collection",
            "https://cards.scryfall.io.evil.test/a.png",
            "https://user@cards.scryfall.io/a.png",
            "file:///etc/passwd",
        ] {
            assert!(image_url(&format!("/{}", encode(url))).is_err(), "{url}");
        }
        assert!(image_url("/not%20a%20url").is_err());
        assert!(image_url("/%FF").is_err());
    }
}
