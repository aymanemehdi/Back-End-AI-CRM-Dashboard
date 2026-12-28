import { GoogleGenAI } from "@google/genai";
import { ApiError } from "../utils/APIError.js";

// Keep one SDK client for this process so requests can reuse its configuration.
let client = null;
// Read the API key and initialize the SDK only when an AI request needs it.
const getClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  // Fail with a service-unavailable error when AI has not been configured.
  if (!apiKey) {
    throw new ApiError(
      503,
      "Gemini API key is not configured. Add GEMINI_API_KEY to the backend .env file."
    );
  }
  // Create the client once; subsequent calls reuse the existing instance.
  if (!client) {
    client = new GoogleGenAI({ apiKey });
  }
  return client;
};
// Allow deployments to choose a model while retaining a default model.
const MODEL = () => process.env.GEMINI_MODEL || "gemini-2.5-flash";
// Report whether the required API key is present without making an API call.

/* ----------------------------- AI Status ----------------------------- */
export const isAIConfigured = () =>
  Boolean(process.env.GEMINI_API_KEY);
// Request structured JSON from Gemini and parse its response into a JS value.
export const generateJSON = async (prompt, schema) => {
  const ai = getClient();
  try {
    // Ask Gemini to format its output as JSON and follow the supplied schema.
    const response = await ai.models.generateContent({
      model: MODEL(),
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: schema,
        temperature: 0.6,
      },
    });
    // Convert the returned JSON text into an object for callers.
    return JSON.parse(response.text);
  } catch (err) {
    // Keep diagnostic details in server logs, but return a safe API error.
    console.error("Gemini JSON error:", err?.message || err);
    throw new ApiError(
      502,
      "AI request failed. Please try again in a moment."
    );
  }
};
// Request plain text from Gemini; callers can override the creativity setting.
export const generateText = async (
  prompt,
  temperature = 0.7
) => {
  const ai = getClient();
  try {
    // Send the prompt and requested temperature to the configured model.
    const response = await ai.models.generateContent({
      model: MODEL(),
      contents: prompt,
      config: {
        temperature,
      },
    });
    // Remove surrounding whitespace so callers receive clean text.
    return response.text.trim();
  } catch (err) {
    // Log provider details internally and expose a consistent API error.
    console.error("Gemini text error:", err?.message || err);
    throw new ApiError(
      502,
      "AI request failed. Please try again in a moment."
    );
  }
};

/* ----------------------------- Generate Lead Summary ----------------------------- */
// Build a lead-specific prompt and require a predictable assessment structure.
export const generateLeadSummary = async (lead) => {
  // Include available CRM details and readable fallback values for missing data.
  const prompt = `
You are an expert B2B sales analyst for a CRM called TTP CRM.
Analyse the following sales lead and produce a concise assessment.

Lead details:
- Name: ${lead.name || "N/A"}
- Company: ${lead.company || "N/A"}
- Email: ${lead.email || "N/A"}
- Current pipeline stage: ${lead.status || "New"}
- Potential deal value: $${lead.value || 0}
- Source: ${lead.source || "Unknown"}
- Notes: ${lead.notes || "None"}

Return JSON only.
`;
  // Describe the fields Gemini must return, including accepted priority values.
  const schema = {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description: "2-3 sentence executive summary of the lead",
      },
      riskScore: {
        type: "integer",
        description: "Risk of losing this deal, 0 (safe) to 100 (high risk)",
      },
      suggestedPriority: {
        type: "string",
        enum: ["Low", "Medium", "High"],
      },
      nextBestAction: {
        type: "string",
        description: "One concrete recommended next step",
      },
    },
    required: [
      "summary",
      "riskScore",
      "suggestedPriority",
      "nextBestAction",
    ],
  };
  // Reuse the shared JSON request and parsing behavior.
  return generateJSON(prompt, schema);
};

// Draft a lead-specific email using the requested purpose and tone.
export const generateEmail = async ({
  lead,
  purpose,
  tone,
  sender,
}) => {
  const prompt = `
You are an assistant helping a sales representative write a concise email.
Draft an email using the information below. Do not invent facts or commitments.

Lead details:
- Name: ${lead.name || "N/A"}
- Company: ${lead.company || "N/A"}
- Email: ${lead.email || "N/A"}
- Pipeline stage: ${lead.status || "New"}
- Potential deal value: $${lead.value || 0}
- Notes: ${lead.notes || "None"}

Email purpose: ${purpose || "Follow up"}
Tone: ${tone || "Professional"}
Sender name: ${sender?.name || "Your sales representative"}
Sender company: ${sender?.company || "N/A"}

Return JSON only.
`;
  const schema = {
    type: "object",
    properties: {
      subject: {
        type: "string",
        description: "A concise email subject line",
      },
      body: {
        type: "string",
        description: "The complete email body, including greeting and sign-off",
      },
    },
    required: ["subject", "body"],
  };
  return generateJSON(prompt, schema);
};

/* ----------------------------- Generate Sales Insights ----------------------------- */
// Turn aggregate pipeline metrics into actionable sales-performance guidance.
export const generateSalesInsights = async (pipelineStats) => {
  // Serialize the snapshot so the model can inspect its structured metrics.
  const prompt = `
You are a revenue-operations advisor. Given this snapshot of a sales pipeline, identify what is working, what is at risk, and concrete actions to improve conversion.

Pipeline snapshot (JSON):
${JSON.stringify(pipelineStats, null, 2)}

Return JSON only.
`;
  // Require a headline, findings, recommendations, and an overall health score.
  const schema = {
    type: "object",
    properties: {
      headline: {
        type: "string",
        description: "One-sentence summary of pipeline health",
      },
      insights: {
        type: "array",
        description: "3-5 specific, data-driven observations",
        items: { type: "string" },
      },
      recommendations: {
        type: "array",
        description: "3-5 prioritized, actionable recommendations",
        items: { type: "string" },
      },
      healthScore: {
        type: "integer",
        description: "Overall pipeline health, 0-100",
      },
    },
    required: [
      "headline",
      "insights",
      "recommendations",
      "healthScore",
    ],
  };
  // Use the common JSON helper to validate the response format and parse it.
  return generateJSON(prompt, schema);
};