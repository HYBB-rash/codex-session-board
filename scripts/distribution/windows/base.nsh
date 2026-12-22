Target amd64-unicode
Unicode True
ManifestSupportedOS all
RequestExecutionLevel user
!include LogicLib.nsh
!include WinVer.nsh
!include x64.nsh
!define ROOT "$LOCALAPPDATA\CodexEnhancer.Trial"
!define APP "Codex 增强版"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\CodexEnhancer.Trial"
Name "${APP}（内部试用）"

!macro Prepare DEFAULT
    SetShellVarContext current
    SetRegView 64
    UserInfo::GetAccountType
    Pop $0
    ${IfNot} ${IsNativeAMD64}
    ${OrIfNot} ${AtLeastWin11}
    ${OrIf} ${IsServerOS}
    ${OrIf} $0 != "User"
        MessageBox MB_OK|MB_ICONSTOP "请用 Windows 11 x64 普通用户运行，无需管理员权限。" ${DEFAULT}
        SetErrorLevel 1
        Quit
    ${EndIf}
    System::Call 'kernel32::CreateFileW(w "${ROOT}.lock", i 0x10000, i 0, p 0, i 1, i 0x04000100, p 0)p.r1'
    ${If} $1 == -1
        MessageBox MB_OK|MB_ICONSTOP "无法锁定增强版，请等待上次操作完成后重试。" ${DEFAULT}
        SetErrorLevel 1
        Quit
    ${EndIf}
    System::Call 'kernel32::SetEnvironmentVariableW(w "PATH", w "$SYSDIR;$WINDIR")'
    System::Call 'kernel32::SetEnvironmentVariableW(w "SystemRoot", w "$WINDIR")'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_OPTIONS", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_PATH", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_USE_ENV_PROXY", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_CHANNEL_FD", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_COMPILE_CACHE", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_REDIRECT_WARNINGS", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_V8_COVERAGE", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_EXTRA_CA_CERTS", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_TLS_REJECT_UNAUTHORIZED", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "NODE_ICU_DATA", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "OPENSSL_CONF", p 0)'
!macroend
