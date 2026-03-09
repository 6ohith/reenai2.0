import { GoogleGenAI, Type } from "@google/genai";

const apiKey = process.env.GEMINI_API_KEY;

export async function moderateMessage(message: string, topic: string) {
  if (!apiKey) {
    console.warn("GEMINI_API_KEY not found, skipping moderation");
    return { allowed: true, reason: "ok" };
  }

  const ai = new GoogleGenAI({ apiKey });
  
  const prompt = `
    You are Reenai AI, the official moderator for this educational community.
    Classify the following message based on the room topic.
    Room Topic: ${topic}
    Message: ${message}
    
    Rules:
    1. If the message is off-topic, set allowed to false and reason to "offtopic".
    2. If the message contains hate speech, toxic language, or harassment, set allowed to false and reason to "toxic".
    3. If the message is spam or self-promotion, set allowed to false and reason to "spam".
    4. Otherwise, set allowed to true and reason to "ok".
  `;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            allowed: { type: Type.BOOLEAN },
            reason: { type: Type.STRING }
          },
          required: ["allowed", "reason"]
        }
      }
    });

    const result = JSON.parse(response.text || '{"allowed": true, "reason": "ok"}');
    return result;
  } catch (error) {
    console.error("Moderation error:", error);
    return { allowed: true, reason: "ok" }; // Fallback to allow if AI fails
  }
}
