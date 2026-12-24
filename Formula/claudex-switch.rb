class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "19e53a1517ca630b6df5fc95e6a5b27558532a615e5806e82a94d5cf75daf205"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "b9021c771af21b00d13722c895ec5d0ccdb8c886001cd9fa9463aeb9247a145f"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "cc1dd8909c511ad24857033e383f1139457ff3e7651e35b6cc11c7f21885252e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.1/claudex-switch-linux-x64.tar.gz"
      sha256 "f20698b9b2738511b65e94e1ba93b26b15ecc710d4284183029420acdc8d9305"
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
