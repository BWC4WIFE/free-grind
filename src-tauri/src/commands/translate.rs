use serde::Serialize;
use serde_json::{json, Value};

use crate::error::AppError;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateResult {
    pub translated_text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub provider: String,
}

fn build_http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(AppError::from)
}

async fn translate_via_gemini(
    client: &reqwest::Client,
    api_key: &str,
    text: &str,
    target_lang: &str,
) -> Result<TranslateResult, AppError> {
    let target_name = if target_lang == "th" { "Thai" } else { "English" };
    let prompt = format!(
        "Translate the following chat message naturally and conversationally into {target_name}. \
         Preserve tone, slang, emojis, and line breaks. Output ONLY the translated text with no quotes or explanation:\n\n{text}"
    );
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    );
    let body = json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": { "temperature": 0.2 }
    });

    let response = client.post(url).json(&body).send().await?;
    if !response.status().is_success() {
        return Err(AppError::Http(format!(
            "Gemini API returned status {}",
            response.status()
        )));
    }

    let payload: Value = response.json().await?;
    let translated = payload["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .map(str::trim)
        .unwrap_or("");

    if translated.is_empty() {
        return Err(AppError::Http("Empty Gemini translation response".into()));
    }

    Ok(TranslateResult {
        translated_text: translated.to_string(),
        source_lang: "auto".to_string(),
        target_lang: target_lang.to_string(),
        provider: "gemini".to_string(),
    })
}

async fn translate_via_google_gtx(
    client: &reqwest::Client,
    text: &str,
    source_lang: &str,
    target_lang: &str,
) -> Result<TranslateResult, AppError> {
    let response = client
        .get("https://translate.googleapis.com/translate_a/single")
        .query(&[
            ("client", "gtx"),
            ("sl", source_lang),
            ("tl", target_lang),
            ("dt", "t"),
            ("q", text),
        ])
        .send()
        .await?;

    if !response.status().is_success() {
        return Err(AppError::Http(format!(
            "Google Translate returned status {}",
            response.status()
        )));
    }

    let payload: Value = response.json().await?;
    let segments = payload[0]
        .as_array()
        .ok_or_else(|| AppError::Http("Unexpected Google Translate payload".into()))?;

    let mut combined = String::new();
    for seg in segments {
        if let Some(part) = seg[0].as_str() {
            combined.push_str(part);
        }
    }
    let translated = combined.trim().to_string();
    if translated.is_empty() {
        return Err(AppError::Http("Empty Google Translate response".into()));
    }

    let detected = payload[2].as_str().unwrap_or(source_lang).to_string();
    Ok(TranslateResult {
        translated_text: translated,
        source_lang: detected,
        target_lang: target_lang.to_string(),
        provider: "google".to_string(),
    })
}

async fn translate_via_mymemory(
    client: &reqwest::Client,
    text: &str,
    source_lang: &str,
    target_lang: &str,
) -> Result<TranslateResult, AppError> {
    let sl = if source_lang == "auto" {
        if target_lang == "th" { "en" } else { "th" }
    } else {
        source_lang
    };
    let langpair = format!("{sl}|{target_lang}");

    let response = client
        .get("https://api.mymemory.translated.net/get")
        .query(&[("q", text), ("langpair", langpair.as_str())])
        .send()
        .await?;

    if !response.status().is_success() {
        return Err(AppError::Http(format!(
            "MyMemory returned status {}",
            response.status()
        )));
    }

    let payload: Value = response.json().await?;
    let translated = payload["responseData"]["translatedText"]
        .as_str()
        .map(str::trim)
        .unwrap_or("");

    if translated.is_empty() {
        return Err(AppError::Http("Empty MyMemory translation response".into()));
    }

    Ok(TranslateResult {
        translated_text: translated.to_string(),
        source_lang: sl.to_string(),
        target_lang: target_lang.to_string(),
        provider: "mymemory".to_string(),
    })
}

#[tauri::command]
pub async fn translate_text(
    text: String,
    target_lang: String,
    source_lang: Option<String>,
    gemini_api_key: Option<String>,
) -> Result<TranslateResult, AppError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err(AppError::Http("Nothing to translate".into()));
    }

    let client = build_http_client()?;
    let sl = source_lang.as_deref().unwrap_or("auto");

    if let Some(key) = gemini_api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        if let Ok(result) = translate_via_gemini(&client, key, trimmed, &target_lang).await {
            return Ok(result);
        }
    }

    if let Ok(result) = translate_via_google_gtx(&client, trimmed, sl, &target_lang).await {
        return Ok(result);
    }

    translate_via_mymemory(&client, trimmed, sl, &target_lang).await
}
