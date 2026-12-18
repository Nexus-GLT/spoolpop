; Spoolpop: Eintrag im Kontextmenue "Oeffnen mit" fuer 3D-Modelle.
; Bewusst NICHT als Standard-App: Ein Doppelklick auf .3mf oeffnet weiter
; Bambu Studio (oder was vorher eingestellt war).
; (Datei ohne Umlaute, weil NSIS sie sonst ohne BOM falsch liest.)

!define FW_PROGID "Spoolpop.Modell"

!macro FW_OEFFNEN_MIT EXT
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${FW_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".${EXT}" ""
!macroend

!macro FW_OEFFNEN_MIT_ENTFERNEN EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${FW_PROGID}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\${FW_PROGID}" "" "3D-Modell (Spoolpop)"
  WriteRegStr SHCTX "Software\Classes\${FW_PROGID}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\${FW_PROGID}\shell\open" "" "Mit Spoolpop bearbeiten"
  WriteRegStr SHCTX "Software\Classes\${FW_PROGID}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "Spoolpop"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  !insertmacro FW_OEFFNEN_MIT "3mf"
  !insertmacro FW_OEFFNEN_MIT "stl"
  !insertmacro FW_OEFFNEN_MIT "obj"
  !insertmacro FW_OEFFNEN_MIT "glb"
  ; Bis 0.9.14 stand hier auch .usdz, das Spoolpop gar nicht lesen kann: beim Aktualisieren austragen
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "usdz"
  DeleteRegValue SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".usdz"
  ; Explorer ueber die neuen Eintraege informieren
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "3mf"
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "stl"
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "obj"
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "glb"
  !insertmacro FW_OEFFNEN_MIT_ENTFERNEN "usdz"
  DeleteRegKey SHCTX "Software\Classes\${FW_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
