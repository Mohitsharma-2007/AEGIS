using System.Collections.ObjectModel;
using Ages.Contracts;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Ages.Core;

/// <summary>
/// MVVM Presenter for the native WinUI 3 Notch (mirrors HeyClicky.Core.Notch.NotchPresenter).
/// </summary>
public sealed partial class NotchPresenter : ObservableObject
{
    [ObservableProperty]
    private bool _isExpanded;

    [ObservableProperty]
    private bool _isListening;

    [ObservableProperty]
    private bool _isBusy;

    [ObservableProperty]
    private NotchViewMode _currentView = NotchViewMode.Home;

    [ObservableProperty]
    private string _statusLine = "Ready · Win+Shift Drawing · Ctrl+Alt+Space Voice";

    [ObservableProperty]
    private string _activeModelLabel = "mercury-3 (1,000+ tok/s)";

    [ObservableProperty]
    private string _promptText = string.Empty;

    [ObservableProperty]
    private string _replySummary = string.Empty;

    public ObservableCollection<AgentJobSnapshot> ActiveJobs { get; } = new();

    public string TimeGreeting
    {
        get
        {
            var h = DateTime.Now.Hour;
            if (h < 12) return "Morning, Mohit.";
            if (h < 17) return "Afternoon, Mohit.";
            return "Evening, Mohit.";
        }
    }
}
