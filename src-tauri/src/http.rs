//! Helpers shared by the commands that reach outside servers.

/// Reads a whole response body, giving up once it passes `max_bytes` so a
/// misbehaving server can't fill memory.
pub async fn read_capped(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("The server's reply was cut off: {error}"))?
    {
        if body.len() + chunk.len() > max_bytes {
            return Err("The server's reply was too large.".to_owned());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// A user-facing message for a request that got no answer at all.
pub fn send_error_message(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The server took too long to answer.".to_owned()
    } else if error.is_connect() {
        "Couldn't reach the server.".to_owned()
    } else {
        format!("The request failed: {}", error.without_url())
    }
}
