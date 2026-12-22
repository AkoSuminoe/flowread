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

; Updating and uninstalling delete the whole folder, so it must be FlowRead's own.
; Sets _OK to 1 for a new or empty folder, for a FlowRead installation, and for one that was interrupted.
!define UNFINISHED_KEY "Software\${APP_PACKAGE_NAME}-setup"
!define KEPT_FILES "$LOCALAPPDATA\${APP_PACKAGE_NAME}-setup"
!macro checkFolder _OK
  Push $1
  Push $2
  StrCpy ${_OK} 1
  StrCpy $2 0
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
    StrCpy $2 1
  ${EndIf}
  ; A registered folder also needs files of the app: it may have been emptied and used for something else.
  ${If} ${FileExists} "$INSTDIR\chrome_100_percent.pak"
    ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $1 == $INSTDIR
      StrCpy $2 1
    ${EndIf}
    ReadRegStr $1 HKCU "${UNFINISHED_KEY}" Folder
    ${If} $1 == $INSTDIR
      StrCpy $2 1
    ${EndIf}
  ${EndIf}
  ${If} $2 == 0
    FindFirst $1 $2 "$INSTDIR\*.*"
    ${DoWhile} $2 != ""
      ${If} $2 != "."
      ${AndIf} $2 != ".."
        StrCpy ${_OK} 0
        ${ExitDo}
      ${EndIf}
      FindNext $1 $2
    ${Loop}
    FindClose $1
  ${EndIf}
  Pop $2
  Pop $1
!macroend

; The template also closes programs in folders whose name only starts the same, and fails on an apostrophe.
; Returns 10 if FlowRead runs and 11 if not. Without PowerShell, a program file that cannot be opened is running.
!macro folderProcesses _ACTION _RETURN
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "$$ErrorActionPreference = 'Stop'; $$p = @(Get-CimInstance Win32_Process | ? { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:FLOWREAD_FOLDER, 'OrdinalIgnoreCase') }); ${_ACTION}; if ($$p.Count) { exit 10 } else { exit 11 }"`
  Pop ${_RETURN}
  ${If} ${_RETURN} != 10
  ${AndIf} ${_RETURN} != 11
    StrCpy ${_RETURN} 11
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ClearErrors
      FileOpen $R2 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
      ${If} ${Errors}
        StrCpy ${_RETURN} 10
      ${Else}
        FileClose $R2
      ${EndIf}
      ClearErrors
    ${EndIf}
  ${EndIf}
!macroend

; Runs right before setup changes anything, whatever pages were shown.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !insertmacro checkFolder $R0
    ${If} $R0 == 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "This folder already holds other files. Run Setup again and choose another folder." /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
  !endif
  System::Call 'kernel32::SetEnvironmentVariable(t "FLOWREAD_FOLDER", t "$INSTDIR\")'
  ${If} ${isUpdated}
    Sleep 1000
  ${EndIf}
  !insertmacro folderProcesses "" $R0
  ${If} $R0 == 10
    ${IfNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK closeApp
      Quit
      closeApp:
    ${EndIf}
    DetailPrint "$(appClosing)"
    StrCpy $R1 0
    ${Do}
      !insertmacro folderProcesses "$$p | % { Stop-Process -Force -ErrorAction SilentlyContinue -Id $$_.ProcessId }" $R0
      Sleep 500
      !insertmacro folderProcesses "" $R0
      ${If} $R0 == 11
        ${ExitDo}
      ${EndIf}
      IntOp $R1 $R1 + 1
      ${If} $R1 > 3
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY tryAgain
        Quit
        tryAgain:
      ${EndIf}
    ${Loop}
  ${EndIf}
  !ifndef BUILD_UNINSTALLER
    WriteRegStr HKCU "${UNFINISHED_KEY}" Folder $INSTDIR
    ; The old version is removed with its whole folder, but a .env there belongs to the user.
    ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R0 == ""
      StrCpy $R0 $INSTDIR
    ${EndIf}
    ${If} ${FileExists} "$R0\.env"
    ${AndIf} ${FileExists} "$R0\${APP_EXECUTABLE_FILENAME}"
      CreateDirectory "${KEPT_FILES}"
      ClearErrors
      CopyFiles /SILENT "$R0\.env" "${KEPT_FILES}\.env"
      ${If} ${Errors}
        MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not save a copy of your .env file, so nothing was changed." /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${EndIf}
  !endif
!macroend

!macro customInstall
  ${If} ${FileExists} "${KEPT_FILES}\.env"
  ${AndIfNot} ${FileExists} "$INSTDIR\.env"
    CopyFiles /SILENT "${KEPT_FILES}\.env" "$INSTDIR\.env"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\.env"
    RMDir /r "${KEPT_FILES}"
  ${EndIf}
  DeleteRegKey HKCU "${UNFINISHED_KEY}"
!macroend

!macro customUnInit
  !insertmacro currentUserOnly
!macroend

!macro customInit
  !insertmacro currentUserOnly
  ${If} ${Silent}
    !insertmacro checkFolder $R0
    ${If} $R0 == 0
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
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
    !insertmacro checkFolder $R0
    ${If} $R0 == 0
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      !insertmacro checkFolder $R0
      ${If} $R0 == 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "This folder already holds other files. Run Setup again and choose another folder."
        Quit
      ${EndIf}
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
    DeleteRegKey HKCU "${UNFINISHED_KEY}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "!${APP_PACKAGE_NAME}-recovery"
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-recovery"
    RMDir /r "${KEPT_FILES}"
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION "Also delete your saved scripts and settings? This cannot be undone." IDNO keepData
      RMDir /r "$APPDATA\presenter-notes-overlay"
      keepData:
    ${EndIf}
  ${EndIf}
!macroend
