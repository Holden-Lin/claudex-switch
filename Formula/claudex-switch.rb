class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "3240152f601c917b3eb5dfe919a0fea97279ee3632c6fd7ca345143822890197"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "92da7ea8f7b699751c299ca05c9d5cbc53b5ade718a4cf5f07cc57475420dc5b"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "bb754d1eeb6e76174876a218ab66b7b9ccfaadc1d2e7fef24a2e6e46fee544a0"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.0/claudex-switch-linux-x64.tar.gz"
      sha256 "224ed934b5de21c187ffdce98f62a8f736dbddddc12cd386a69a997f12fcac14"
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
