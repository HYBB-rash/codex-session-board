!include "base.nsh"
OutFile "${OUTPUT}"
VIProductVersion "${VERSION}.0"
!macro Version LANG NAME CREDIT
    VIAddVersionKey /LANG=${LANG} "FileDescription" "${NAME}"
    VIAddVersionKey /LANG=${LANG} "FileVersion" "${VERSION}"
    VIAddVersionKey /LANG=${LANG} "LegalCopyright" "${CREDIT}"
!macroend
!insertmacro Version ${LANG_ENGLISH} "Codex Enhancer (internal trial)" "Codex Enhancer contributors"
!insertmacro Version ${LANG_SIMPCHINESE} "Codex 增强版（内部试用）" "Codex Enhancer 贡献者"
!insertmacro Message Failed "The operation could not be completed. Disable Codex Enhancer and quit the app. Check for shortcut conflicts and verify the installation folder and version. Keep the original files." "操作未完成。请先停用增强版并退出，核对同名入口、安装目录和版本。请保留原文件。"
!insertmacro Message Installed "Use the Start menu to open or disable Codex Enhancer." "请从开始菜单打开或停用 Codex 增强版。"
Function un.onInit
    !insertmacro SelectLanguage
FunctionEnd
!tempfile START
!tempfile DISABLE
!makensis '-NOCONFIG -WX -V2 -DACTION=start -DSTUB="${START}" entry.nsi' = 0
!makensis '-NOCONFIG -WX -V2 -DACTION=disable -DSTUB="${DISABLE}" entry.nsi' = 0
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
AutoCloseWindow true

!macro Manage ACTION
    SetOutPath "$PLUGINSDIR"
    File "manage.mjs"
    nsExec::Exec '"$PLUGINSDIR\node.exe" --no-global-search-paths "$PLUGINSDIR\manage.mjs" ${ACTION} "${VERSION}" "$LOCALAPPDATA" "$SMPROGRAMS" "$SYSDIR" "$LANGUAGE"'
    Pop $0
    StrCmp $0 "0" done failed
failed:
    MessageBox MB_OK|MB_ICONSTOP "$(Failed)" /SD IDOK
    SetErrorLevel 1
    Quit
done:
!macroend

Section
    !insertmacro Prepare "/SD IDOK"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=node.exe" "${PAYLOAD}/runtime/node.exe"
    SetOutPath "$SYSDIR"
    ClearErrors
    CreateShortCut "$PLUGINSDIR\start.lnk" "${ROOT}\Start.exe"
    CreateShortCut "$PLUGINSDIR\disable.lnk" "${ROOT}\Disable.exe"
    IfErrors failed
    SetOutPath "$PLUGINSDIR\payload"
    File /r "${PAYLOAD}/*"
    File "/oname=Start.exe" "${START}"
    File "/oname=Disable.exe" "${DISABLE}"
    WriteUninstaller "$PLUGINSDIR\payload\Uninstall.exe"
    IfErrors failed
    !insertmacro Manage install
    MessageBox MB_OK "$(Installed)" /SD IDOK
SectionEnd
!delfile "${START}"
!delfile "${DISABLE}"

Section "Uninstall"
    !insertmacro Prepare "/SD IDOK"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=node.exe" "${PAYLOAD}/runtime/node.exe"
    !insertmacro Manage remove
    DeleteRegKey /ifempty HKCU "${ARP}"
SectionEnd
