class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.44.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "91200010d74f4d1c69cc539dfd45f4faf183166d8fe8f358df764dc22686cff8"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "9e91643707d88b76ee0688787c72fc121698568f3daacbc474b6e63ebafb720b"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "f8527cd7118e275436e263007ad59c9830fcd04f01f413196d55a6e0a9c7267b"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.44.2/claudex-switch-linux-x64.tar.gz"
      sha256 "5732cbed59d7e1af4144910f7c6a169e5a19ea5ff132a0fd08747eb95d57481b"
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
