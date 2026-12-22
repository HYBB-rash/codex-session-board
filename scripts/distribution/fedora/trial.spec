%global source_date_epoch_from_changelog 0
%global debug_package %{nil}
%global _build_id_links none
%global __brp_strip %{nil}
%global __brp_strip_comment_note %{nil}
%global __brp_strip_lto %{nil}

Name: codex-enhancer-trial
Version: %{enhancer_version}
Release: 1
Summary: Local session board launcher for verified Codex desktop builds (internal trial)
License: LicenseRef-Internal-Trial
ExclusiveArch: x86_64
Requires: /usr/bin/bash, /usr/bin/zenity, /usr/bin/notify-send, /usr/bin/rpm, /usr/bin/ss, /usr/bin/getfattr

%description
Current-user session board for use with a separately installed official desktop
client. Starts only after local confirmation. Internal evaluation build.

%install
dst="%{buildroot}%{_libexecdir}/%{name}"
mkdir -p "$dst"
cp -R "$PAYLOAD"/. "$dst/"
chmod -R u+rwX,go+rX,go-w "$dst"
install -m755 "$INPUT/launcher" "$dst/launcher"
install -Dm644 "$INPUT/%{name}.desktop" "%{buildroot}%{_datadir}/applications/%{name}.desktop"
install -Dm644 "$dst/dist/board-assets/board.svg" "%{buildroot}%{_datadir}/icons/hicolor/scalable/apps/%{name}.svg"

%files
%{_libexecdir}/%{name}
%{_datadir}/applications/%{name}.desktop
%{_datadir}/icons/hicolor/scalable/apps/%{name}.svg
