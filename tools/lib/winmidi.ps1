# MIDI helper for the synblast CLI (Windows PowerShell 5.1, winmm.dll only: no module, no download).
# Reads one JSON request per line on stdin and answers with one JSON line on stdout:
#   {"op":"list"}                       -> {"ok":true,"inputs":[...],"outputs":[...]}
#   {"op":"open","name":"SYNBLAST"}     -> {"ok":true} | {"ok":false,"error":"..."}
#   {"op":"send","hex":["903C64",...]}  -> {"ok":true,"messages":N,"bytes":N,"elapsedMs":N}
#   {"op":"close"}                      -> {"ok":true}, then the helper exits
# Messages are paced at MIDI cable speed (31,250 baud: 320 us per byte) with a busy wait, because
# Windows timers tick at 1-15 ms.

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class WinMidi
{
    const uint MHDR_DONE = 1;
    const uint MIDIERR_STILLPLAYING = 65;
    const long MICROS_PER_BYTE = 320;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct MIDIINCAPS
    {
        public ushort wMid;
        public ushort wPid;
        public uint vDriverVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname;
        public uint dwSupport;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct MIDIOUTCAPS
    {
        public ushort wMid;
        public ushort wPid;
        public uint vDriverVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname;
        public ushort wTechnology;
        public ushort wVoices;
        public ushort wNotes;
        public ushort wChannelMask;
        public uint dwSupport;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MIDIHDR
    {
        public IntPtr lpData;
        public uint dwBufferLength;
        public uint dwBytesRecorded;
        public IntPtr dwUser;
        public uint dwFlags;
        public IntPtr lpNext;
        public IntPtr reserved;
        public uint dwOffset;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 4)] public IntPtr[] dwReserved;
    }

    [DllImport("winmm.dll")] static extern uint midiInGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint midiInGetDevCapsW(UIntPtr id, out MIDIINCAPS caps, uint size);
    [DllImport("winmm.dll")] static extern uint midiOutGetNumDevs();
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint midiOutGetDevCapsW(UIntPtr id, out MIDIOUTCAPS caps, uint size);
    [DllImport("winmm.dll")] static extern uint midiOutOpen(out IntPtr handle, uint id, IntPtr callback, IntPtr instance, uint flags);
    [DllImport("winmm.dll")] static extern uint midiOutShortMsg(IntPtr handle, uint msg);
    [DllImport("winmm.dll")] static extern uint midiOutPrepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern uint midiOutLongMsg(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern uint midiOutUnprepareHeader(IntPtr handle, IntPtr header, uint size);
    [DllImport("winmm.dll")] static extern uint midiOutClose(IntPtr handle);

    static IntPtr output = IntPtr.Zero;

    public static string[] Inputs()
    {
        uint count = midiInGetNumDevs();
        string[] names = new string[count];
        for (uint i = 0; i < count; i++)
        {
            MIDIINCAPS caps;
            if (midiInGetDevCapsW(new UIntPtr(i), out caps, (uint)Marshal.SizeOf(typeof(MIDIINCAPS))) != 0)
                throw new Exception("cannot read MIDI input " + i);
            names[i] = caps.szPname;
        }
        return names;
    }

    public static string[] Outputs()
    {
        uint count = midiOutGetNumDevs();
        string[] names = new string[count];
        for (uint i = 0; i < count; i++)
        {
            MIDIOUTCAPS caps;
            if (midiOutGetDevCapsW(new UIntPtr(i), out caps, (uint)Marshal.SizeOf(typeof(MIDIOUTCAPS))) != 0)
                throw new Exception("cannot read MIDI output " + i);
            names[i] = caps.szPname;
        }
        return names;
    }

    public static void Open(string name)
    {
        string[] outs = Outputs();
        int index = -1;
        for (int i = 0; i < outs.Length; i++)
        {
            if (string.Equals(outs[i], name, StringComparison.OrdinalIgnoreCase)) { index = i; break; }
        }
        if (index < 0) throw new Exception("no MIDI output named " + name);
        Close();
        IntPtr handle;
        uint rc = midiOutOpen(out handle, (uint)index, IntPtr.Zero, IntPtr.Zero, 0);
        if (rc != 0) throw new Exception("cannot open MIDI output " + name + " (winmm error " + rc + ")");
        output = handle;
    }

    public static void Close()
    {
        if (output == IntPtr.Zero) return;
        midiOutClose(output);
        output = IntPtr.Zero;
    }

    static byte[] Parse(string hex)
    {
        if (hex == null || hex.Length == 0 || hex.Length % 2 != 0) throw new Exception("bad MIDI message '" + hex + "'");
        byte[] bytes = new byte[hex.Length / 2];
        for (int i = 0; i < bytes.Length; i++)
        {
            bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
        }
        if (bytes[0] < 0x80) throw new Exception("MIDI message '" + hex + "' does not start with a status byte");
        if (bytes[0] != 0xF0 && bytes.Length > 3) throw new Exception("MIDI message '" + hex + "' is longer than 3 bytes and is not SysEx");
        if (bytes[0] == 0xF0 && bytes[bytes.Length - 1] != 0xF7) throw new Exception("SysEx '" + hex + "' does not end with F7");
        return bytes;
    }

    static void SendLong(byte[] bytes)
    {
        int headerSize = Marshal.SizeOf(typeof(MIDIHDR));
        IntPtr data = Marshal.AllocHGlobal(bytes.Length);
        IntPtr header = Marshal.AllocHGlobal(headerSize);
        try
        {
            Marshal.Copy(bytes, 0, data, bytes.Length);
            MIDIHDR hdr = new MIDIHDR();
            hdr.lpData = data;
            hdr.dwBufferLength = (uint)bytes.Length;
            hdr.dwReserved = new IntPtr[4];
            Marshal.StructureToPtr(hdr, header, false);
            uint rc = midiOutPrepareHeader(output, header, (uint)headerSize);
            if (rc != 0) throw new Exception("midiOutPrepareHeader failed (winmm error " + rc + ")");
            try
            {
                rc = midiOutLongMsg(output, header, (uint)headerSize);
                if (rc != 0) throw new Exception("midiOutLongMsg failed (winmm error " + rc + ")");
                Stopwatch wait = Stopwatch.StartNew();
                while ((((MIDIHDR)Marshal.PtrToStructure(header, typeof(MIDIHDR))).dwFlags & MHDR_DONE) == 0)
                {
                    if (wait.ElapsedMilliseconds > 10000) throw new Exception("SysEx was not sent within 10 seconds");
                    Thread.SpinWait(200);
                }
            }
            finally
            {
                Stopwatch wait = Stopwatch.StartNew();
                while (midiOutUnprepareHeader(output, header, (uint)headerSize) == MIDIERR_STILLPLAYING && wait.ElapsedMilliseconds < 10000)
                    Thread.SpinWait(200);
            }
        }
        finally
        {
            Marshal.FreeHGlobal(header);
            Marshal.FreeHGlobal(data);
        }
    }

    // Returns { messages, bytes, elapsedMs }. Each message starts no sooner than 320 us per byte of
    // the previous message after the previous one started; the call returns once the last one has
    // had its time on the cable.
    public static long[] Send(string[] hex)
    {
        if (output == IntPtr.Zero) throw new Exception("no MIDI output is open");
        List<byte[]> messages = new List<byte[]>();
        long total = 0;
        foreach (string h in hex)
        {
            byte[] m = Parse(h);
            messages.Add(m);
            total += m.Length;
        }

        long ticksPerByte = Stopwatch.Frequency * MICROS_PER_BYTE / 1000000;
        Stopwatch clock = Stopwatch.StartNew();
        long next = 0;
        foreach (byte[] m in messages)
        {
            while (clock.ElapsedTicks < next) Thread.SpinWait(20);
            long started = clock.ElapsedTicks;
            if (m[0] == 0xF0)
            {
                SendLong(m);
            }
            else
            {
                uint packed = m[0];
                if (m.Length > 1) packed |= (uint)m[1] << 8;
                if (m.Length > 2) packed |= (uint)m[2] << 16;
                uint rc = midiOutShortMsg(output, packed);
                if (rc != 0) throw new Exception("midiOutShortMsg failed (winmm error " + rc + ")");
            }
            next = started + ticksPerByte * m.Length;
        }
        while (clock.ElapsedTicks < next) Thread.SpinWait(20);
        return new long[] { messages.Count, total, (long)Math.Round(clock.Elapsed.TotalMilliseconds) };
    }
}
'@

function ConvertTo-AsciiJson($value) {
    $json = $value | ConvertTo-Json -Compress -Depth 4
    [regex]::Replace($json, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
}

function Write-Reply($value) {
    [Console]::Out.WriteLine((ConvertTo-AsciiJson $value))
    [Console]::Out.Flush()
}

try {
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) { break }
        if ($line.Trim().Length -eq 0) { continue }
        $exit = $false
        try {
            $req = $line | ConvertFrom-Json
            switch ($req.op) {
                'list' {
                    $reply = [ordered]@{ ok = $true; inputs = [string[]][WinMidi]::Inputs(); outputs = [string[]][WinMidi]::Outputs() }
                }
                'open' {
                    [WinMidi]::Open([string]$req.name)
                    $reply = [ordered]@{ ok = $true }
                }
                'send' {
                    $r = [WinMidi]::Send([string[]]@($req.hex))
                    $reply = [ordered]@{ ok = $true; messages = $r[0]; bytes = $r[1]; elapsedMs = $r[2] }
                }
                'close' {
                    [WinMidi]::Close()
                    $reply = [ordered]@{ ok = $true }
                    $exit = $true
                }
                default {
                    $reply = [ordered]@{ ok = $false; error = "unknown op '$($req.op)'" }
                }
            }
        } catch {
            $message = $_.Exception.Message
            if ($_.Exception.InnerException) { $message = $_.Exception.InnerException.Message }
            $reply = [ordered]@{ ok = $false; error = $message }
        }
        Write-Reply $reply
        if ($exit) { break }
    }
} finally {
    [WinMidi]::Close()
}
