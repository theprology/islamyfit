Pod::Spec.new do |s|
  s.name = 'FloatingPlayback'
  s.version = '1.0.0'
  s.summary = 'Islamyfit floating playback audio session'
  s.description = 'Configures the audio session for supported system picture in picture.'
  s.license = 'MIT'
  s.author = 'Islamyfit'
  s.homepage = 'https://islamyfit.com'
  s.platform = :ios, '16.4'
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.swift_version = '5.9'
end
