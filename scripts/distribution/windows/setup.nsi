!include "base.nsh"
OutFile "${OUTPUT}"
LoadLanguageFile "${NSISDIR}/Contrib/Language files/SimpChinese.nlf"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "FileDescription" "${APP}（内部试用）"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Codex Enhancer contributors"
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
    nsExec::Exec '"$PLUGINSDIR\node.exe" --no-global-search-paths "$PLUGINSDIR\manage.mjs" ${ACTION} "${VERSION}" "$LOCALAPPDATA" "$SMPROGRAMS" "$SYSDIR"'
    Pop $0
    StrCmp $0 "0" done failed
failed:
    MessageBox MB_OK|MB_ICONSTOP "操作未完成。请先停用增强版并退出，核对同名入口、安装目录和版本。请保留原文件。" /SD IDOK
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
    MessageBox MB_OK "请从开始菜单打开「${APP}」。需要关闭增强时可选择「停用 ${APP}」。" /SD IDOK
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
