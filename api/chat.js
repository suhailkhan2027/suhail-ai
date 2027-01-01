export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");

  // 1. Validate request method
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      success: false,
      error: "Only POST requests are allowed."
    });
  }

  // 2. Check server credentials
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;

  if (!accountId || !apiToken) {
    console.error("Cloudflare environment variables are missing.");

    return res.status(500).json({
      success: false,
      error: "AI service configuration is incomplete."
    });
  }

  // 3. Validate incoming message
  const body = req.body || {};
  let messages = Array.isArray(body.messages)
    ? body.messages
    : [{ role: "user", content: body.message }];

  messages = messages.filter(
    item =>
      item &&
      ["user", "assistant"].includes(item.role) &&
      typeof item.content === "string" &&
      item.content.trim()
  );

  if (!messages.length) {
    return res.status(400).json({
      success: false,
      error: "Please enter a valid message."
    });
  }

  const prompt = messages
    .slice(-20)
    .map(item => `${item.role}: ${item.content.trim()}`)
    .join("\n") + "\nassistant:";

  if (prompt.length > 20000) {
    return res.status(413).json({
      success: false,
      error: "Your conversation is too long. Please start a new chat."
    });
  }

  // 4. Connect to Cloudflare AI
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/meta/llama-3.1-8b-instruct`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ prompt }),
        signal: controller.signal
      }
    );

    const responseText = await response.text();

    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      console.error("Cloudflare returned an invalid response.");

      return res.status(502).json({
        success: false,
        error: "The AI service returned an invalid response."
      });
    }

    if (!response.ok || data.success === false) {
      console.error("Cloudflare AI request failed:", {
        status: response.status,
        errors: data.errors?.map(error => error.message)
      });

      return res.status(502).json({
        success: false,
        error: "The AI service could not process your request. Please try again."
      });
    }

    const reply = data.result?.response;

    if (typeof reply !== "string" || !reply.trim()) {
      return res.status(502).json({
        success: false,
        error: "The AI service returned an empty answer."
      });
    }

    // 5. Send successful response
    return res.status(200).json({
      success: true,
      reply: reply.trim()
    });

  } catch (error) {
    console.error("AI connection error:", error.name);

    if (error.name === "AbortError") {
      return res.status(504).json({
        success: false,
        error: "The AI service took too long. Please try again."
      });
    }

    return res.status(502).json({
      success: false,
      error: "Unable to connect to the AI service. Please try again."
    });

  } finally {
    clearTimeout(timeout);
  }
}
