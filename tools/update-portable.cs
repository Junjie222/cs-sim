using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Security.Cryptography;
using System.Windows.Forms;

class Update {
    static void Launch(string target) {
        Process.Start(new ProcessStartInfo(target) {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(target)
        });
    }

    static int Main(string[] args) {
        if (args.Length != 4) return 1;
        string target = args[1], staged = args[2], backup = staged + ".previous";
        try {
            try {
                using (var app = Process.GetProcessById(Int32.Parse(args[0]))) {
                    if (!app.WaitForExit(60000)) throw new IOException("cs-sim is still running.");
                }
            } catch (ArgumentException) { /* The app has already exited. */ }
            using (var hash = SHA256.Create())
            using (var file = File.OpenRead(staged)) {
                string digest = BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "");
                if (!String.Equals(digest, args[3], StringComparison.OrdinalIgnoreCase))
                    throw new IOException("The downloaded file changed.");
            }
            // The portable launcher can outlive Electron while it removes its temporary files.
            for (int i = 0; ; i++) {
                try { File.Replace(staged, target, backup); break; }
                catch (IOException) { if (i >= 120) throw; }
                catch (UnauthorizedAccessException) { if (i >= 120) throw; }
                Thread.Sleep(250);
            }
            try { Launch(target); }
            catch { File.Replace(backup, target, null); throw; }
            try { File.Delete(backup); } catch (IOException) {} catch (UnauthorizedAccessException) {}
            return 0;
        } catch (Exception error) {
            MessageBox.Show("Could not finish the update. " + error.Message +
                "\nDownload the latest version from github.com/Junjie222/cs-sim/releases/latest.",
                "cs-sim", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
