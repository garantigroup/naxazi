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
    private bool loginOpen;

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
            core.BasicAuthenticationRequested += Authenticate;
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
            browser.CoreWebView2Controller.AcceleratorKeyPressed += (_, args) =>
            {
                if (args.KeyEventKind != CoreWebView2KeyEventKind.KeyDown && args.KeyEventKind != CoreWebView2KeyEventKind.SystemKeyDown) return;
                if (args.VirtualKey == (uint)Keys.F11) { args.Handled = true; BeginInvoke((Action)(() => SetFullScreen(!full))); }
                if (args.VirtualKey == (uint)Keys.F5) { args.Handled = true; BeginInvoke((Action)(() => core.Reload())); }
                if (args.VirtualKey == (uint)Keys.Escape && full && !core.ContainsFullScreenElement) { args.Handled = true; BeginInvoke((Action)(() => SetFullScreen(false))); }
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

    private void Authenticate(object? sender, CoreWebView2BasicAuthenticationRequestedEventArgs args)
    {
        if (!Allowed(args.Uri) || loginOpen) { args.Cancel = true; return; }
        var deferral = args.GetDeferral();
        loginOpen = true;
        try
        {
            using var dialog = new Form { Text = "GARANTI Studio — შესვლა", Width = 390, Height = 230, StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, ShowInTaskbar = false, Font = new Font("Segoe UI", 10) };
            var username = new TextBox { Text = "garanti", Left = 20, Top = 40, Width = 335 };
            var password = new TextBox { Left = 20, Top = 99, Width = 335, UseSystemPasswordChar = true };
            var ok = new Button { Text = "შესვლა", DialogResult = DialogResult.OK, Left = 155, Top = 142, Width = 95 };
            var cancel = new Button { Text = "გაუქმება", DialogResult = DialogResult.Cancel, Left = 260, Top = 142, Width = 95 };
            dialog.Controls.AddRange(new Control[] { new Label { Text = "მომხმარებელი", Left = 20, Top = 16, AutoSize = true }, username, new Label { Text = "პაროლი", Left = 20, Top = 75, AutoSize = true }, password, ok, cancel });
            dialog.AcceptButton = ok; dialog.CancelButton = cancel; dialog.ActiveControl = password;
            if (dialog.ShowDialog(this) == DialogResult.OK) { args.Response.UserName = username.Text; args.Response.Password = password.Text; }
            else args.Cancel = true;
        }
        finally { loginOpen = false; deferral.Complete(); }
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
