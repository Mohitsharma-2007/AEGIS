namespace Ages.Contracts;

public enum DrawingMode
{
    TwoD,
    ThreeD
}

public enum NotchViewMode
{
    Collapsed,
    Home,
    Agents,
    Apps,
    Settings
}

public sealed record VisualPartPlan(
    string Name,
    string Note,
    string Form
);

public sealed record SemanticVisualPlan(
    string Kind,
    string Title,
    string Summary,
    IReadOnlyList<VisualPartPlan> Parts
);

public sealed record ThreeDPartRecipe(
    string Id,
    string Name,
    string Kind,
    float[] Position,
    float[] Rotation,
    float[] Scale,
    string ColorHex,
    float Metalness,
    float Roughness,
    string Description
);

public sealed record ThreeDSceneRecipe(
    string Id,
    string Title,
    string Summary,
    IReadOnlyList<ThreeDPartRecipe> Parts
);

public sealed record BuiltMeshData(
    float[] Positions,
    float[] Normals,
    float[]? Uvs,
    uint[] Indices,
    float[] Samples
);

public sealed record AgentJobSnapshot(
    string JobId,
    string AgentName,
    string Objective,
    string Status,
    string? Summary,
    DateTimeOffset UpdatedAt
);

public sealed record ModelRoutingConfig(
    string DailyProvider,
    string DailyModel,
    string VisionProvider,
    string VisionModel,
    string ThreeDProvider,
    string ThreeDModel
);
