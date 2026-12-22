!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Silent installs skip the mode page. Reject an explicit machine-wide request too.
!macro currentUserOnly
  ${If} ${isForAllUsers}
    Abort
  ${EndIf}
  StrCpy $hasPerMachineInstallation "0"
  !insertmacro setInstallModePerUser
!macroend

!macro customUnInit
  !insertmacro currentUserOnly
!macroend

!macro customInit
  !insertmacro currentUserOnly
  StrCpy $desktopChoice ${BST_CHECKED}
  ${If} ${isNoDesktopShortcut}
    StrCpy $desktopChoice ${BST_UNCHECKED}
  ${EndIf}
  ; Keep the template's shortcut creation, update and removal logic.
  !define /redef isNoDesktopShortcut '$desktopChoice == 0'
!macroend

!macro customPageAfterChangeDir
  Var desktopChoice
  Var desktopBox
  Page custom shortcutPage shortcutLeave
  Function shortcutPage
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "FlowRead is always in the Start menu. You can add a desktop shortcut."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateCheckbox} 0 0 100% 14u "Create a desktop shortcut"
    Pop $desktopBox
    ${NSD_SetState} $desktopBox $desktopChoice
    nsDialogs::Show
  FunctionEnd

  Function shortcutLeave
    ${NSD_GetState} $desktopBox $desktopChoice
  FunctionEnd
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "!${APP_PACKAGE_NAME}-recovery"
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-recovery"
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION "Also delete your saved scripts and settings? This cannot be undone." IDNO keepData
      RMDir /r "$APPDATA\presenter-notes-overlay"
      keepData:
    ${EndIf}
  ${EndIf}
!macroend
