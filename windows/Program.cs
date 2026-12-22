using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

namespace GarantiStudio;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new StudioWindow());
    }
}

internal sealed class StudioWindow : Form
{
    private static readonly Uri Home = new("https://naxazi.sulikoananidze999.workers.dev/");
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly Label loading = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = "GARANTI Studio • იტვირთება…", Font = new Font("Segoe UI", 16) };
    private bool full;
    private FormBorderStyle oldBorder;
    private FormWindowState oldState;

    public StudioWindow()
    {
        Text = "GARANTI Studio — აზომვის ფურცელი";
        MinimumSize = new Size(760, 500);
        WindowState = FormWindowState.Maximized;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(browser);
        Controls.Add(loading);
        loading.BringToFront();
        Shown += async (_, _) => await InitializeAsync();
    }

    private static bool Allowed(string? address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
        uri.Scheme == Uri.UriSchemeHttps && uri.Host == Home.Host && uri.IsDefaultPort;

    private async Task InitializeAsync()
    {
        try
        {
            string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GARANTI", "Studio", "WebView2");
            Directory.CreateDirectory(data);
            var env = await CoreWebView2Environment.CreateAsync(null, data);
            await browser.EnsureCoreWebView2Async(env);
            var core = browser.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.NavigationStarting += (_, args) => { if (!Allowed(args.Uri)) args.Cancel = true; };
            core.NewWindowRequested += (_, args) => { args.Handled = true; if (Allowed(args.Uri)) core.Navigate(args.Uri); };
            core.PermissionRequested += (_, args) => { args.State = CoreWebView2PermissionState.Deny; };
            core.DownloadStarting += Download;
            core.ContainsFullScreenElementChanged += (_, _) => SetFullScreen(core.ContainsFullScreenElement);
            core.NavigationCompleted += (_, args) =>
            {
                if (args.IsSuccess) { loading.Visible = false; browser.Visible = true; }
                else if (args.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                {
                    loading.Text = "კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი.\nF5 — ხელახლა ჩატვირთვა";
                    loading.Visible = true; loading.BringToFront();
                }
            };
            core.Navigate(Home.AbsoluteUri);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            loading.Text = "საჭიროა Microsoft Edge WebView2 Runtime.\nდააყენე Microsoft-ის ოფიციალური საიტიდან.";
            if (MessageBox.Show(this, "გავხსნათ WebView2-ის ოფიციალური ჩამოტვირთვის გვერდი?", "GARANTI Studio", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            loading.Text = "აპლიკაცია ვერ გაეშვა.\n" + ex.Message;
        }
    }

    private void Download(object? sender, CoreWebView2DownloadStartingEventArgs args)
    {
        var deferral = args.GetDeferral();
        try
        {
            using var dialog = new SaveFileDialog { FileName = Path.GetFileName(args.ResultFilePath), InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), OverwritePrompt = true, Filter = "ყველა ფაილი (*.*)|*.*" };
            args.Handled = true;
            if (dialog.ShowDialog(this) == DialogResult.OK) args.ResultFilePath = dialog.FileName;
            else args.Cancel = true;
        }
        finally { deferral.Complete(); }
    }

    private void SetFullScreen(bool enabled)
    {
        if (enabled == full) return;
        if (enabled) { oldBorder = FormBorderStyle; oldState = WindowState; FormBorderStyle = FormBorderStyle.None; WindowState = FormWindowState.Maximized; }
        else { FormBorderStyle = oldBorder; WindowState = oldState; }
        full = enabled;
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11) { SetFullScreen(!full); return true; }
        if (keyData == Keys.F5 && browser.CoreWebView2 != null) { browser.CoreWebView2.Reload(); return true; }
        return base.ProcessCmdKey(ref msg, keyData);
    }
}
