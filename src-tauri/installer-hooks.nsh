!define AUTOSHUTDOWN_NAME "AutoShutdown"
!define SHORTCUT_NAME "自动关机"
!define MUI_CUSTOMFUNCTION_GUIEND LocalizeDesktopShortcutAfterFinish
Var AutoShutdownInstallCompleted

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
  StrCpy $AutoShutdownInstallCompleted 1
  !insertmacro LocalizeShortcut "$SMPROGRAMS"
  !insertmacro LocalizeShortcut "$DESKTOP"
!macroend

Function LocalizeDesktopShortcutAfterFinish
  ; Interactive installation creates the optional desktop shortcut on the finish page.
  ${If} $AutoShutdownInstallCompleted = 1
    !insertmacro LocalizeShortcut "$DESKTOP"
  ${EndIf}
FunctionEnd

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
