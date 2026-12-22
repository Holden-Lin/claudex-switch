class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.42.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.42.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "0d5101f3ad4f190f9d0d7d29f0a2890de8ca38ebed087646a4c7b291c62cfe27"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.42.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "b6ad4f72f12b62375bf9aff5acb6443fa0ef6d0918b008b11f0889d347f07f83"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.42.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "741cd3bdae2b32c18063bb5862a9f33605e60832924ff38403009483025a6cca"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.42.0/claudex-switch-linux-x64.tar.gz"
      sha256 "8bed65c4145342f5a674293a51751de502b88fd2c4a31abe86b15c86c10e7a5a"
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
