!define AUTOSHUTDOWN_NAME "AutoShutdown"
!define SHORTCUT_NAME "自动关机"
!define MUI_CUSTOMFUNCTION_GUIEND LocalizeDesktopShortcutAfterFinish
!include "${__FILEDIR__}\..\out\frontend-assets.nsh"
Var AutoShutdownInstallCompleted

!macro UpdateCliPath operation
  Push $R8
  Push $R9
  StrCpy $R8 "user"
  !if "${INSTALLMODE}" == "both"
    ${If} $MultiUser.InstallMode == "AllUsers"
      StrCpy $R8 "machine"
    ${EndIf}
  !else if "${INSTALLMODE}" == "perMachine"
    StrCpy $R8 "machine"
  !endif
  nsExec::ExecToStack /TIMEOUT=30000 '"$INSTDIR\autoshutdown-cli.exe" --installer-path ${operation} $R8'
  Pop $R9
  Pop $R8
  ${If} $R9 != "0"
    DetailPrint "$R8"
    MessageBox MB_OK|MB_ICONSTOP "无法更新 AutoShutdown CLI 的 PATH 注册，请检查权限后重试。" /SD IDOK
    Abort
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend

!macro LocalizeShortcut directory
  !insertmacro IsShortcutTarget "${directory}\${AUTOSHUTDOWN_NAME}.lnk" "$INSTDIR\${AUTOSHUTDOWN_NAME}.exe"
  Pop $0
  ${If} $0 = 1
    ${If} ${FileExists} "${directory}\${SHORTCUT_NAME}.lnk"
      !insertmacro IsShortcutTarget "${directory}\${SHORTCUT_NAME}.lnk" "$INSTDIR\${AUTOSHUTDOWN_NAME}.exe"
      Pop $0
      ${If} $0 = 1
        Delete "${directory}\${AUTOSHUTDOWN_NAME}.lnk"
      ${EndIf}
    ${Else}
      Rename "${directory}\${AUTOSHUTDOWN_NAME}.lnk" "${directory}\${SHORTCUT_NAME}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro UpdateCliPath add
  Call RemoveStaleFrontendAssets
  StrCpy $AutoShutdownInstallCompleted 1
  !insertmacro LocalizeShortcut "$SMPROGRAMS"
  !insertmacro LocalizeShortcut "$DESKTOP"
!macroend

Function RemoveStaleFrontendAssets
  Push $0
  Push $1
  Push $2

  FindFirst $0 $1 "$INSTDIR\resources\frontend\assets\index-*"
  ${While} $1 != ""
    !insertmacro SkipCurrentFrontendAsset
    StrCpy $2 $1 6
    ${If} $2 == "index-"
      ${GetFileExt} "$1" $2
      ${If} $2 == "js"
      ${OrIf} $2 == "css"
        Delete "$INSTDIR\resources\frontend\assets\$1"
      ${EndIf}
    ${EndIf}
    nextAsset:
    FindNext $0 $1
  ${EndWhile}
  FindClose $0
  ClearErrors

  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function LocalizeDesktopShortcutAfterFinish
  ; Interactive installation creates the optional desktop shortcut on the finish page.
  ${If} $AutoShutdownInstallCompleted = 1
    !insertmacro LocalizeShortcut "$DESKTOP"
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\autoshutdown-cli.exe"
    !insertmacro UpdateCliPath remove
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; The stock uninstaller switches to the current user when removing app data.
    !if "${INSTALLMODE}" == "both"
      ${If} $MultiUser.InstallMode == "AllUsers"
        SetShellVarContext all
      ${EndIf}
    !else if "${INSTALLMODE}" == "perMachine"
      SetShellVarContext all
    !endif
    !insertmacro RemoveLocalizedShortcut "$SMPROGRAMS"
    !insertmacro RemoveLocalizedShortcut "$DESKTOP"
  ${EndIf}
!macroend

!macro RemoveLocalizedShortcut directory
  !insertmacro IsShortcutTarget "${directory}\${SHORTCUT_NAME}.lnk" "$INSTDIR\${AUTOSHUTDOWN_NAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro UnpinShortcut "${directory}\${SHORTCUT_NAME}.lnk"
    Delete "${directory}\${SHORTCUT_NAME}.lnk"
  ${EndIf}
!macroend
