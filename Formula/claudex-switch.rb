class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.34.5"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.5/claudex-switch-darwin-arm64.tar.gz"
      sha256 "d31277df0d7b1951095469aae1c737fd690a1bc51c3687da3c67ee6ccb2d65f7"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.5/claudex-switch-darwin-x64.tar.gz"
      sha256 "2f9c356677ea79fa5d2b03634543533c32763b08336126edf8ea696881d4538a"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.5/claudex-switch-linux-arm64.tar.gz"
      sha256 "3edf2e04ac52e4c27dd74c45e46f3ddf0ae7e2e23fb5497105ef69c97b6ccfde"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.34.5/claudex-switch-linux-x64.tar.gz"
      sha256 "112a97f4be9b9886a1ef30a33426798725062760d26e86d216828639b409c1c2"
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
