class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.36.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "f5feced730914dbf0f0d7c957ffacca4674bc2a4521abf56d6d5ca3f26f990f6"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "edfb69ccef77d0c4c69614effec6e35a023dbc2db5a65b563094fd6b9b126c4c"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "76cb0c078217fd22fe6e8439cc1904f72bda4546a9df85b42c84b8e9977bff08"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.0/claudex-switch-linux-x64.tar.gz"
      sha256 "0e51e0acd36a6c674961d0e86861dbf6f412b947d1d73ba74aaa5f8c1c6af446"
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
