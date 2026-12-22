using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("PaperNeuron")]
[assembly: System.Reflection.AssemblyProduct("PaperNeuron")]

internal static class Launcher
{
    private const string Address = "http://127.0.0.1:4196";

    [STAThread]
    private static int Main(string[] args)
    {
        bool headless = Array.IndexOf(args, "--headless") >= 0;
        try
        {
            string app = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
            if (!File.Exists(Path.Combine(app, "node.exe")) || !File.Exists(Path.Combine(app, "server.mjs"))
                || !File.Exists(Path.Combine(app, "dist", "index.html")))
                throw new FileNotFoundException("程序文件不完整。请先解压整个 ZIP，再双击 PaperNeuron.exe。");

            var start = new ProcessStartInfo(Path.Combine(app, "node.exe"), "server.mjs --parent-pipe") {
                WorkingDirectory = app, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            start.EnvironmentVariables.Remove("PAPERNEURON_OPENAI_KEY");
            start.EnvironmentVariables.Remove("PAPERNEURON_MODEL");
            start.EnvironmentVariables["PORT"] = "4196";
            start.EnvironmentVariables["PAPERNEURON_AI"] = "off";
            using (var server = Process.Start(start))
            {
                try
                {
                    var errors = server.StandardError.ReadToEndAsync();
                    var ready = server.StandardOutput.ReadLineAsync();
                    if (!ready.Wait(15000)) throw new TimeoutException("本机服务启动超时，请关闭后重试。");
                    if (ready.Result != "PaperNeuron: " + Address)
                    {
                        string detail = errors.Wait(1500) ? errors.Result : "";
                        throw new InvalidOperationException(detail.Contains("EADDRINUSE")
                            ? "端口 4196 已被占用。请检查 PaperNeuron 是否已经启动，或关闭占用该端口的程序。"
                            : "无法启动本机服务，请检查解压的文件。\n" + detail);
                    }
                    if (headless)
                    {
                        Console.WriteLine(Address);
                        Console.ReadLine();
                    }
                    else ShowWindow(server);
                }
                finally
                {
                    server.StandardInput.Close();
                    if (!server.WaitForExit(3000)) server.Kill();
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (headless) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, "PaperNeuron", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static void OpenBrowser()
    {
        try { Process.Start(new ProcessStartInfo(Address) { UseShellExecute = true }); }
        catch (Win32Exception)
        {
            MessageBox.Show("无法打开默认浏览器。请在浏览器中访问 " + Address, "PaperNeuron");
        }
    }

    private static void ShowWindow(Process server)
    {
        Application.EnableVisualStyles();
        using (var window = new Form {
            Text = "PaperNeuron · 论文研究网络", ClientSize = new Size(400, 170),
            FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false,
            StartPosition = FormStartPosition.CenterScreen, AutoScaleMode = AutoScaleMode.Dpi,
            Font = new Font("Microsoft YaHei UI", 9)
        })
        using (var monitor = new Timer { Interval = 1000 })
        {
            window.Controls.Add(new Label {
                Left = 20, Top = 18, AutoSize = true,
                Text = "本机服务已启动  ·  " + Address + "\n\n请保留此窗口。退出前请先保存笔记并关闭网页。"
            });
            var open = new Button { Left = 20, Top = 108, Width = 170, Height = 38, Text = "打开研究网络" };
            var stop = new Button { Left = 210, Top = 108, Width = 170, Height = 38, Text = "停止并退出" };
            open.Click += delegate { OpenBrowser(); };
            stop.Click += delegate { window.Close(); };
            window.Controls.AddRange(new Control[] { open, stop });
            window.Shown += delegate { OpenBrowser(); };
            monitor.Tick += delegate {
                if (!server.HasExited) return;
                monitor.Stop();
                MessageBox.Show(window, "本机服务意外停止，请重新启动 PaperNeuron。", "PaperNeuron");
                window.Close();
            };
            monitor.Start();
            Application.Run(window);
        }
    }
}
