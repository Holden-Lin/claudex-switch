class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.35.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.35.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "5623ff8add2e47b3fa104390f393b51b182a2f3929883ba1bd878bd601c9c206"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.35.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "d17da77d45088784a05e3b357976f47c3226da7abd30ab30220444f42475bb2e"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.35.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "07018887e0823606a118b10bf72204c577ee4147ef06376c82409b57b8497162"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.35.0/claudex-switch-linux-x64.tar.gz"
      sha256 "6d02eaceb26f1312fada5ffa26d8ebae6268f92bf4e835cd1f95f3d34889b2c5"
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
