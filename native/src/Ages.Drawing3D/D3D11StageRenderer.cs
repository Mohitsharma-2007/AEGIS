using Vortice.Direct3D;
using Vortice.Direct3D11;

namespace Ages.Drawing3D;

/// <summary>
/// Native Direct3D 11 3D Stage initializer with automatic WARP software fallback
/// (mirrors HeyClicky.Drawing3D.dll's D3D11CreateDevice + WARP fallback).
/// </summary>
public sealed class D3D11StageRenderer : IDisposable
{
    public ID3D11Device? Device { get; private set; }
    public ID3D11DeviceContext? Context { get; private set; }
    public bool UsingWarpFallback { get; private set; }

    public void Initialize()
    {
        if (Device != null) return;

        var flags = DeviceCreationFlags.BgraSupport;
        FeatureLevel[] levels = [FeatureLevel.Level_11_1, FeatureLevel.Level_11_0, FeatureLevel.Level_10_1];

        var hr = D3D11.D3D11CreateDevice(
            null,
            DriverType.Hardware,
            flags,
            levels,
            out var dev,
            out var ctx);

        if (hr.Failure || dev == null || ctx == null)
        {
            UsingWarpFallback = true;
            D3D11.D3D11CreateDevice(
                null,
                DriverType.Warp,
                flags,
                levels,
                out dev,
                out ctx).CheckError();
        }

        Device = dev;
        Context = ctx;
    }

    public void Dispose()
    {
        Context?.Dispose();
        Device?.Dispose();
        Context = null;
        Device = null;
    }
}
