class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.38.0"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.38.0/claudex-switch-darwin-arm64.tar.gz"
      sha256 "f959248207c0a3203c66b4f2e99c5a9e9e17c79fb565bae956e65e2039aacbbb"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.38.0/claudex-switch-darwin-x64.tar.gz"
      sha256 "7b4e9292eca65acca66c76e7a53cfd89ce2fd772e5a43887b5015bdb3d674fd0"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.38.0/claudex-switch-linux-arm64.tar.gz"
      sha256 "ebf42c355d4d6c941516e0374b5695ad774f958a078e4e6f2cfde316814cb0ac"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.38.0/claudex-switch-linux-x64.tar.gz"
      sha256 "983bbb972e4d459d5135905900bb47dc28a3ecd8a0841d690fe21ee45458d461"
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
