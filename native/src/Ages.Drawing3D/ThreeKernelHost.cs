using System.Collections.Concurrent;
using System.Text.Json;
using Ages.Contracts;
using Microsoft.ClearScript.V8;

namespace Ages.Drawing3D;

/// <summary>
/// Native ClearScript V8 3D kernel host (mirrors HeyClicky.Drawing3D.dll / ClickyThreeKernel).
/// Executes clicky-three.js + clicky-three-parts.js in an isolated V8 runtime on a background
/// thread to build real-time Three.js bevelled/lathed meshes into native Float32/Uint32 buffers
/// for Direct3D 11 rendering — ZERO HTML, ZERO WebView.
/// </summary>
public sealed class ThreeKernelHost : IDisposable
{
    private readonly V8ScriptEngine _engine;
    private readonly ConcurrentDictionary<string, BuiltMeshData> _cache = new();

    public ThreeKernelHost(string engineAssetsDir)
    {
        _engine = new V8ScriptEngine(V8ScriptEngineFlags.DisableGlobalMembers);
        var threePath = Path.Combine(engineAssetsDir, "clicky-three.js");
        var partsPath = Path.Combine(engineAssetsDir, "clicky-three-parts.js");

        if (File.Exists(threePath))
            _engine.Execute(File.ReadAllText(threePath));
        if (File.Exists(partsPath))
            _engine.Execute(File.ReadAllText(partsPath));
    }

    public BuiltMeshData BuildPart(string kind, object recipe)
    {
        var recipeJson = JsonSerializer.Serialize(recipe);
        var key = $"{kind}:{recipeJson}";
        if (_cache.TryGetValue(key, out var hit)) return hit;

        dynamic result = _engine.Script.clickyThreeBuild(kind, recipeJson);
        float[] positions = CopyFloatArray(result.positions);
        float[] normals = CopyFloatArray(result.normals);
        float[]? uvs = result.uvs != null ? CopyFloatArray(result.uvs) : null;
        uint[] indices = CopyUintArray(result.indices);
        float[] samples = CopyFloatArray(result.samples);

        var built = new BuiltMeshData(positions, normals, uvs, indices, samples);
        _cache[key] = built;
        return built;
    }

    private static float[] CopyFloatArray(dynamic jsTypedArray)
    {
        int len = (int)jsTypedArray.length;
        var arr = new float[len];
        for (int i = 0; i < len; i++) arr[i] = Convert.ToSingle(jsTypedArray[i]);
        return arr;
    }

    private static uint[] CopyUintArray(dynamic jsTypedArray)
    {
        int len = (int)jsTypedArray.length;
        var arr = new uint[len];
        for (int i = 0; i < len; i++) arr[i] = Convert.ToUInt32(jsTypedArray[i]);
        return arr;
    }

    public void Dispose() => _engine.Dispose();
}
