import { debugArguments } from "./host-integrity.js";
import { windowsFamily } from "./windows-host.js";

export const activatePackage = `
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
    void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
        [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint pid);
}
public static class OfficialActivation {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int GetPackageFullName(IntPtr process, ref uint size, StringBuilder name);
    public static int Launch(string expectedPackage) {
        var cls = Type.GetTypeFromCLSID(new Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c"));
        var manager = (IApplicationActivationManager)Activator.CreateInstance(cls);
        uint pid;
        manager.ActivateApplication("${windowsFamily}!App", "${debugArguments.join(" ")}", 0, out pid);
        using (var child = Process.GetProcessById(checked((int)pid))) {
            uint size = 256;
            var name = new StringBuilder((int)size);
            if (GetPackageFullName(child.Handle, ref size, name) != 0 || name.ToString() != expectedPackage)
                return 0;
            return child.Id;
        }
    }
}
'@
$before = [DateTime]::UtcNow
$childId = [OfficialActivation]::Launch($registration.name)
if ($childId -eq 0) { '"unverified"'; exit }
$child = Get-CimInstance Win32_Process -Filter "ProcessId = $childId"
if (!$child.CreationDate -or $child.CreationDate.ToUniversalTime() -lt $before -or $child.SessionId -ne $session) { 'null'; exit }
@{pid = $childId; created = $child.CreationDate.ToUniversalTime().Ticks.ToString()} | ConvertTo-Json -Compress`;
