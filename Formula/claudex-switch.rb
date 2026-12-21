class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.40.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "08c325f322edb49b68ba89a7127b0af380852cca905f30c90ed2a5b2c2ef62c8"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "804dc5dfb18d5d70525c29047723251b88466cf9420718787783f1142b1c1eaf"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "286785db27f9572f48ee2b1a3d7a43f7ae48615adcee15572cd862c08071b8fa"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.40.0/claudex-switch-linux-x64.tar.gz"
      sha256 "b26721a545e119803ee355753122b6f9b61c926935afbe9ec8618998097dfb2a"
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
