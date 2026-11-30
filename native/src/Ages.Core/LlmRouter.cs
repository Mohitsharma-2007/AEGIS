using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Ages.Contracts;

namespace Ages.Core;

/// <summary>
/// Native .NET HTTP/SSE model router:
/// - Daily tasks & real-time 3D generation: Inception Mercury 3 (~1,000+ tok/s)
/// - Vision & complex reasoning: NVIDIA Nemotron 3.5 Super VL 120B / DeepSeek V4.1 Flash
/// </summary>
public sealed class LlmRouter
{
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(45) };

    public ModelRoutingConfig Routing { get; set; } = new(
        DailyProvider: "inception",
        DailyModel: "mercury-3",
        VisionProvider: "nvidia-nim",
        VisionModel: "nvidia/nemotron-3.5-super-vl-120b-a12b",
        ThreeDProvider: "inception",
        ThreeDModel: "mercury-3"
    );

    public async Task<string> CompleteAsync(
        string endpointUrl,
        string apiKey,
        string model,
        string systemPrompt,
        string userPrompt,
        string? base64JpegImage = null,
        CancellationToken ct = default)
    {
        object userContent = string.IsNullOrWhiteSpace(base64JpegImage)
            ? userPrompt
            : new object[]
            {
                new { type = "text", text = userPrompt },
                new { type = "image_url", image_url = new { url = base64JpegImage } }
            };

        var payload = new
        {
            model,
            temperature = 0.2,
            messages = new object[]
            {
                new { role = "system", content = systemPrompt },
                new { role = "user", content = userContent }
            }
        };

        using var req = new HttpRequestMessage(HttpMethod.Post, endpointUrl);
        if (!string.IsNullOrWhiteSpace(apiKey))
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");

        using var resp = await _http.SendAsync(req, ct);
        var raw = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode)
            throw new InvalidOperationException($"Provider HTTP {(int)resp.StatusCode}: {raw[..Math.Min(240, raw.Length)]}");

        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement
            .GetProperty("choices")[0]
            .GetProperty("message")
            .GetProperty("content")
            .GetString() ?? string.Empty;
    }
}
