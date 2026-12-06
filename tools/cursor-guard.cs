using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// Confines the Windows cursor only while our browser window owns gameplay capture.
internal static class CursorGuard
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect
    {
        public int Left, Top, Right, Bottom;

        public bool Contains(Rect other)
        {
            return other.Left >= Left && other.Top >= Top && other.Right <= Right && other.Bottom <= Bottom;
        }

        public bool SameAs(Rect other)
        {
            return Left == other.Left && Top == other.Top && Right == other.Right && Bottom == other.Bottom;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Point
    {
        public int X, Y;
    }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool GetClipCursor(out Rect bounds);
    [DllImport("user32.dll")] private static extern bool ClipCursor(ref Rect bounds);
    [DllImport("user32.dll")] private static extern bool ClipCursor(IntPtr bounds);

    private static readonly AutoResetEvent Changed = new AutoResetEvent(false);
    private static readonly object State = new object();
    private static bool requested;
    private static volatile bool finished;
    private static Rect? ownedBounds;

    private static void ReadCommands()
    {
        try
        {
            string command;
            while ((command = Console.ReadLine()) != null)
            {
                lock (State) requested = command == "lock";
                Changed.Set();
            }
        }
        catch (IOException) { }
        finally
        {
            finished = true;
            Changed.Set();
        }
    }

    private static void Release()
    {
        Rect current;
        if (ownedBounds.HasValue && GetClipCursor(out current) && ownedBounds.Value.SameAs(current))
            ClipCursor(IntPtr.Zero);
        ownedBounds = null;
    }

    private static void Confine(IntPtr window)
    {
        Rect bounds;
        Rect current;
        if (!GetClientRect(window, out bounds) || bounds.Right <= bounds.Left || bounds.Bottom <= bounds.Top ||
            !GetClipCursor(out current))
        {
            Release();
            return;
        }
        var topLeft = new Point { X = bounds.Left, Y = bounds.Top };
        var bottomRight = new Point { X = bounds.Right, Y = bounds.Bottom };
        if (!ClientToScreen(window, ref topLeft) || !ClientToScreen(window, ref bottomRight))
        {
            Release();
            return;
        }
        bounds = new Rect { Left = topLeft.X, Top = topLeft.Y, Right = bottomRight.X, Bottom = bottomRight.Y };
        if (ownedBounds.HasValue && !ownedBounds.Value.SameAs(current)) ownedBounds = null;
        if (!bounds.Contains(current) && ClipCursor(ref bounds)) ownedBounds = bounds;
    }

    private static int Main(string[] args)
    {
        ulong handle;
        uint processId;
        if (args.Length != 2 || !ulong.TryParse(args[0], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out handle) ||
            !uint.TryParse(args[1], out processId)) return 2;
        var window = new IntPtr(unchecked((long)handle));
        uint owner;
        if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out owner) == 0 || owner != processId) return 2;

        // Match the physical pixels used by ClipCursor across mixed-DPI monitors.
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) { }
        new Thread(ReadCommands) { IsBackground = true }.Start();
        try
        {
            while (!finished)
            {
                if (GetWindowThreadProcessId(window, out owner) == 0 || owner != processId) break;
                int interval;
                lock (State)
                {
                    if (requested && GetForegroundWindow() == window && IsWindowVisible(window) && !IsIconic(window)) Confine(window);
                    else
                    {
                        requested = false;
                        Release();
                    }
                    interval = requested ? 25 : 250;
                }
                Changed.WaitOne(interval);
            }
        }
        finally { Release(); }
        return 0;
    }
}
