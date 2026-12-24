!include "base.nsh"
!insertmacro Message Unverified "The launcher or runtime files could not be verified. Reinstall Codex Enhancer or open the official app." "增强入口或运行文件无法核对。请重新安装，或使用原版入口。"
SilentInstall silent
OutFile "${STUB}"
!macro Check path
    System::Call 'kernel32::GetFileAttributesW(w "$EXEDIR${path}") i.r0'
    IntOp $0 $0 & 0x400
    StrCmp $0 0 0 error
!macroend

Section
    !insertmacro Prepare ""
    StrCmp $EXEDIR "${ROOT}" 0 error
    ReadRegStr $0 HKCU "${ARP}" "Owner"
    StrCmp $0 "" error
    !insertmacro Check ""
    !insertmacro Check "\runtime"
    !insertmacro Check "\runtime\node.exe"
    !insertmacro Check "\dist"
    !insertmacro Check "\dist\bin"
    !insertmacro Check "\dist\bin\codex-enhancer.js"
    System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'
    System::Call 'kernel32::LCIDToLocaleName(i r0, w .r1, i 85, i 0) i.r2'
    ${If} $2 > 0
        System::Call 'kernel32::SetEnvironmentVariableW(w "CODEX_ENHANCER_UI_LANGUAGES", w r1)'
    ${EndIf}
    SetOutPath "$EXEDIR"
    nsExec::Exec '"$EXEDIR\runtime\node.exe" --no-global-search-paths "$EXEDIR\dist\bin\codex-enhancer.js" desktop ${ACTION}'
    Pop $0
    StrCmp $0 "0" done
    StrCmp $0 "error" error
    SetErrorLevel $0
    Quit
error:
    MessageBox MB_OK|MB_ICONSTOP "$(Unverified)"
    SetErrorLevel 1
done:
SectionEnd
