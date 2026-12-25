class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.48.4"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.4/claudex-switch-darwin-arm64.tar.gz"
      sha256 "4ace3c4b18fe40b11b83feea6a09f6c45a2b8da0db00d5f931d9e66850cf1bf3"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.4/claudex-switch-darwin-x64.tar.gz"
      sha256 "53d85f51aa922dfd90131d1353097268399834cc78e7aff639780e34fbf8eae5"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.4/claudex-switch-linux-arm64.tar.gz"
      sha256 "14d49ce87d0fa06cb232388fd7da83a72f4728cbded1c27919d2e5793d97639d"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.48.4/claudex-switch-linux-x64.tar.gz"
      sha256 "093bfce1e778e40016b4b5d1fcd2f17c84af3a8bebc4611d26f93598bce78786"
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
