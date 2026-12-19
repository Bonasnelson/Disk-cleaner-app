; "Analyze with Tidy Drive" in File Explorer, for folders and drives.
; SHCTX is the all-users registry, as the app is installed per machine.

!macro customInstall
  WriteRegStr SHCTX "Software\Classes\Directory\shell\TidyDriveAnalyze" "" "Analyze with ${PRODUCT_NAME}"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\TidyDriveAnalyze" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr SHCTX "Software\Classes\Directory\shell\TidyDriveAnalyze\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--analyze=%1"'
  WriteRegStr SHCTX "Software\Classes\Drive\shell\TidyDriveAnalyze" "" "Analyze with ${PRODUCT_NAME}"
  WriteRegStr SHCTX "Software\Classes\Drive\shell\TidyDriveAnalyze" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr SHCTX "Software\Classes\Drive\shell\TidyDriveAnalyze\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--analyze=%1"'
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Classes\Directory\shell\TidyDriveAnalyze"
  DeleteRegKey SHCTX "Software\Classes\Drive\shell\TidyDriveAnalyze"
!macroend
