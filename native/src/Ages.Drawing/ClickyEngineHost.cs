using System.Diagnostics;
using Microsoft.ClearScript.V8;

namespace Ages.Drawing;

/// <summary>
/// Native ClearScript V8 bridge for clicky-draw-native.js + clicky-draw-engine.js (v1.6)
/// + clicky-draw-pieces.js — mirrors HeyClicky.Drawing.dll without any HTML or WebView!
/// The engine paints into the synthetic SVG DOM provided by clicky-draw-native.js,
/// and Win2D renders the drained vector records directly onto the GPU surface.
/// </summary>
public sealed class ClickyEngineHost : IDisposable
{
    private readonly V8ScriptEngine _v8;
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly string _piecesSource;

    public ClickyEngineHost(string engineAssetsDir)
    {
        _v8 = new V8ScriptEngine(V8ScriptEngineFlags.EnableDynamicModuleImports);
        _v8.AddHostObject("__host", new NativeDrawBridge(_clock));

        var nativeJs = Path.Combine(engineAssetsDir, "clicky-draw-native.js");
        var engineJs = Path.Combine(engineAssetsDir, "clicky-draw-engine.js");
        var piecesJs = Path.Combine(engineAssetsDir, "clicky-draw-pieces.js");

        if (File.Exists(nativeJs)) _v8.Execute(File.ReadAllText(nativeJs));
        if (File.Exists(engineJs)) _v8.Execute(File.ReadAllText(engineJs));
        _piecesSource = File.Exists(piecesJs) ? File.ReadAllText(piecesJs) : string.Empty;
    }

    public string RunDrawingProgram(string programCode, int width = 1280, int height = 720)
    {
        var fullCode = string.IsNullOrEmpty(_piecesSource)
            ? programCode
            : _piecesSource + "\n" + programCode;

        _v8.Script.__agesCode = fullCode;
        _v8.Script.__agesW = width;
        _v8.Script.__agesH = height;

        var drained = _v8.Evaluate(@"
            (function() {
                if (typeof clickyCanvas !== 'undefined' && clickyCanvas.start) {
                    clickyCanvas.start({ w: __agesW, h: __agesH, surface: 'card' });
                    clickyCanvas.update(__agesCode, true);
                    return JSON.stringify(__drainRender ? __drainRender() : {});
                }
                if (typeof ClickyDraw !== 'undefined' && ClickyDraw.runCode) {
                    var marks = ClickyDraw.runCode(__agesCode, __agesW, __agesH);
                    return JSON.stringify({ marks: marks });
                }
                return '{}';
            })()
        ");
        return Convert.ToString(drained) ?? "{}";
    }

    public void Dispose() => _v8.Dispose();

    public sealed class NativeDrawBridge
    {
        private readonly Stopwatch _sw;
        public NativeDrawBridge(Stopwatch sw) => _sw = sw;

        public double now() => _sw.Elapsed.TotalSeconds;
        public void log(string msg) => Debug.WriteLine($"[Ages.Drawing] {msg}");
        public void schedule(int id, double seconds) { /* Managed by native composition timer */ }
        public void cancel(int id) { }
        public double measureText(string text, string font, double size) => Math.Max(8, text.Length * size * 0.56);
    }
}
