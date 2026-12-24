Target amd64-unicode
Unicode True
ManifestSupportedOS all
RequestExecutionLevel user
!include LogicLib.nsh
!include WinVer.nsh
!include x64.nsh
!define ROOT "$LOCALAPPDATA\CodexEnhancer.Trial"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\CodexEnhancer.Trial"
LoadLanguageFile "${NSISDIR}/Contrib/Language files/English.nlf"
LoadLanguageFile "${NSISDIR}/Contrib/Language files/SimpChinese.nlf"

!macro Message KEY EN ZH
    LangString ${KEY} ${LANG_ENGLISH} "${EN}"
    LangString ${KEY} ${LANG_SIMPCHINESE} "${ZH}"
!macroend
!insertmacro Message AppName "Codex Enhancer (internal trial)" "Codex 增强版（内部试用）"
!insertmacro Message Requirements "Run as a standard user on Windows 11 x64. Administrator rights are unnecessary." "请用 Windows 11 x64 普通用户运行，无需管理员权限。"
!insertmacro Message Locked "Codex Enhancer is locked. Wait for the previous operation to finish and try again." "无法锁定增强版，请等待上次操作完成后重试。"
Name "$(AppName)"

!macro SelectLanguage
    System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'
    StrCpy $LANGUAGE ${LANG_ENGLISH}
    ${If} $0 == ${LANG_SIMPCHINESE}
    ${OrIf} $0 == 0x1004
    ${OrIf} $0 == 0x7804
        StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
    ${EndIf}
!macroend

Function .onInit
    !insertmacro SelectLanguage
FunctionEnd

!macro Prepare DEFAULT
    SetShellVarContext current
    SetRegView 64
    UserInfo::GetAccountType
    Pop $0
    ${IfNot} ${IsNativeAMD64}
    ${OrIfNot} ${AtLeastWin11}
    ${OrIf} ${IsServerOS}
    ${OrIf} $0 != "User"
        MessageBox MB_OK|MB_ICONSTOP "$(Requirements)" ${DEFAULT}
        SetErrorLevel 1
        Quit
    ${EndIf}
    System::Call 'kernel32::CreateFileW(w "${ROOT}.lock", i 0x10000, i 0, p 0, i 1, i 0x04000100, p 0)p.r1'
    ${If} $1 == -1
        MessageBox MB_OK|MB_ICONSTOP "$(Locked)" ${DEFAULT}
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
