class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.33.3"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.3/claudex-switch-darwin-arm64.tar.gz"
      sha256 "f36378ef0b52e5b24264555050741007471e37be5b19de987b67d0db40943e54"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.3/claudex-switch-darwin-x64.tar.gz"
      sha256 "76c993729c651c7a51d6ead11ce3f3d7575f01f408e15e8490a9aeb489c82971"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.3/claudex-switch-linux-arm64.tar.gz"
      sha256 "7108dc91503b8dc4569ade2c2cbecf455976335863782c27bd3337c42cf94cd8"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.33.3/claudex-switch-linux-x64.tar.gz"
      sha256 "1b5a2689b84a8e002a066bfebd3e6ff84283e53dc3d3be15ee2a8bc4afb6ff50"
    end
  end

  def install
    bin.install "claudex-switch"
    (share/"doc"/"claudex-switch").install "LICENSE", "COMMERCIAL-LICENSING.md", "THIRD-PARTY-NOTICES.md"
  end

  test do
    assert_match "claudex-switch", shell_output("#{bin}/claudex-switch help")
  end
end
